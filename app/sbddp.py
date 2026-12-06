"""
Run Sensor Bio's own raw-packet decoder (libdevicedataparserjni.so, x86_64, from the Android SDK)
inside the Unicorn CPU emulator, so it works on any OS (macOS arm64 included).

    from sbddp import Decoder
    d = Decoder("libdevicedataparserjni.so")
    for rec_type, csv_row in d.feed(packet_bytes):   # full 0x0E... packet incl. header and CRC
        ...
    d.flush()

rec_type: 0 ppg, 1 imu, 2 gyro, ... (see TYPE_NAMES); csv_row: "ts_ns,v1,v2,..."
"""
import math, struct
from elftools.elf.elffile import ELFFile
from elftools.elf.relocation import RelocationSection
from unicorn import Uc, UC_ARCH_X86, UC_MODE_64, UC_HOOK_CODE, UC_PROT_ALL
from unicorn.x86_const import *

TYPE_NAMES = ['ppg', 'imu', 'gyro', 'ecg', 'events', 'steps', 'activity', 'skin_temperature', 'battery',
              'afe_settings', 'worn', 'motion', 'continuous_hr', 'sleep_wake', 'bbi', 'bookends', 'ppg_results']

BASE, STUBS, HEAP, STACK, TLS, RET = 0x10000000, 0x20000000, 0x30000000, 0x40000000, 0x50000000, 0x60000000
HEAP_SIZE, STACK_SIZE = 64 << 20, 4 << 20
ARG = [UC_X86_REG_RDI, UC_X86_REG_RSI, UC_X86_REG_RDX, UC_X86_REG_RCX, UC_X86_REG_R8, UC_X86_REG_R9]


def _pg(n): return (n + 0xFFF) & ~0xFFF


class Decoder:
    def __init__(self, so_path):
        self.uc = uc = Uc(UC_ARCH_X86, UC_MODE_64)
        f = open(so_path, 'rb'); elf = ELFFile(f)
        hi = max(s['p_vaddr'] + s['p_memsz'] for s in elf.iter_segments() if s['p_type'] == 'PT_LOAD')
        uc.mem_map(BASE, _pg(hi), UC_PROT_ALL)
        for s in elf.iter_segments():
            if s['p_type'] == 'PT_LOAD':
                uc.mem_write(BASE + s['p_vaddr'], s.data())
        for addr, size in ((STUBS, 0x10000), (HEAP, HEAP_SIZE), (STACK, STACK_SIZE), (TLS, 0x10000), (RET, 0x1000)):
            uc.mem_map(addr, size, UC_PROT_ALL)
        uc.mem_write(STUBS, b'\xc3' * 0x10000)
        uc.mem_write(RET, b'\xf4')
        uc.reg_write(UC_X86_REG_FS_BASE, TLS + 0x1000)
        uc.mem_write(TLS + 0x1000 + 0x28, struct.pack('<Q', 0x1234567890abcdef))  # stack canary

        dynsym = elf.get_section_by_name('.dynsym')
        self.sym = {s.name: BASE + s['st_value'] for s in dynsym.iter_symbols() if s['st_shndx'] != 'SHN_UNDEF' and s.name}
        self.stub_fn, stub_of = {}, {}
        impl = {'malloc': self._malloc, 'free': lambda: 0, 'posix_memalign': self._posix_memalign,
                'memset': self._memset, 'memcpy': self._memcpy, 'memmove': self._memcpy, '__memcpy_chk': self._memcpy,
                '__strlen_chk': self._strlen, 'strlen': self._strlen, 'ldexpf': self._ldexpf, 'strtod': self._strtod,
                '__vsnprintf_chk': self._vsnprintf_chk, '__stack_chk_fail': self._abort,
                '__cxa_finalize': lambda: 0, '__cxa_atexit': lambda: 0, '__register_atfork': lambda: 0}
        for sec in elf.iter_sections():
            if not isinstance(sec, RelocationSection): continue
            symtab = elf.get_section(sec['sh_link'])
            for r in sec.iter_relocations():
                t, off, add = r['r_info_type'], BASE + r['r_offset'], r['r_addend'] if r.is_RELA() else 0
                if t == 8:  # R_X86_64_RELATIVE
                    uc.mem_write(off, struct.pack('<Q', BASE + add)); continue
                s = symtab.get_symbol(r['r_info_sym'])
                if s['st_shndx'] != 'SHN_UNDEF':
                    val = BASE + s['st_value']
                else:
                    if s.name not in stub_of:
                        a = STUBS + 16 * len(stub_of); stub_of[s.name] = a
                        self.stub_fn[a] = impl.get(s.name, (lambda n=s.name: self._missing(n)))
                    val = stub_of[s.name]
                if t in (6, 7):   # GLOB_DAT, JUMP_SLOT
                    uc.mem_write(off, struct.pack('<Q', val))
                elif t == 1:      # 64
                    uc.mem_write(off, struct.pack('<Q', val + add))
        uc.hook_add(UC_HOOK_CODE, self._on_stub, begin=STUBS, end=STUBS + 0x10000)
        self.heap = HEAP

        size = self.call('ddp_state_size'); align = max(8, self.call('ddp_state_align'))
        self.state = self._alloc(size, align); uc.mem_write(self.state, b'\0' * size)
        self.call('ddp_init', self.state, 0)
        self.cap = max(1 << 16, self.call('Java_com_sensorbio_sensorbiosdk_devicepackets_SB_1DeviceDataParserJni_nativeMinOutputCapacity', 0, 0) or 0)
        self.inbuf, self.outbuf, self.scratch = self._alloc(4096, 16), self._alloc(self.cap, 16), self._alloc(64, 16)
        self.pending = bytearray()
        self.headers = {i: self._cstr(self.call('ddp_header', i)) for i in range(len(TYPE_NAMES))}

    # ---------- emulator plumbing ----------
    def call(self, name, *args):
        uc = self.uc; addr = self.sym[name]
        for r, v in zip(ARG, args): uc.reg_write(r, v & 0xFFFFFFFFFFFFFFFF)
        sp = STACK + STACK_SIZE - 0x1000
        extra = [v & 0xFFFFFFFFFFFFFFFF for v in args[6:]]   # SysV: args 7+ go on the stack
        uc.mem_write(sp, struct.pack('<Q', RET) + b''.join(struct.pack('<Q', v) for v in extra))
        uc.reg_write(UC_X86_REG_RSP, sp)
        uc.emu_start(addr, RET)
        return uc.reg_read(UC_X86_REG_RAX)

    def _on_stub(self, uc, addr, size, _):
        fn = self.stub_fn.get(addr)
        if fn is None: return
        rv = fn()
        if isinstance(rv, tuple):  # ('xmm', bytes)
            uc.reg_write(UC_X86_REG_XMM0, int.from_bytes(rv[1].ljust(16, b'\0'), 'little'))
        elif rv is not None:
            uc.reg_write(UC_X86_REG_RAX, rv & 0xFFFFFFFFFFFFFFFF)

    def _a(self, i): return self.uc.reg_read(ARG[i])
    def _rd(self, a, n): return bytes(self.uc.mem_read(a, n))
    def _cstr(self, a):
        out = bytearray()
        while True:
            b = self._rd(a + len(out), 64); k = b.find(b'\0')
            if k >= 0: out += b[:k]; return out.decode(errors='replace')
            out += b

    def _alloc(self, n, align=16):
        a = (self.heap + align - 1) & ~(align - 1); self.heap = a + max(n, 1)
        if self.heap > HEAP + HEAP_SIZE: raise MemoryError('emulated heap exhausted')
        return a

    def _alloc_state(self): return 0
    def _malloc(self): return self._alloc(self._a(0))
    def _posix_memalign(self):
        p = self._alloc(self._a(2), max(16, self._a(1))); self.uc.mem_write(self._a(0), struct.pack('<Q', p)); return 0
    def _memset(self):
        d, c, n = self._a(0), self._a(1) & 0xFF, self._a(2)
        if n: self.uc.mem_write(d, bytes([c]) * n)
        return d
    def _memcpy(self):
        d, s, n = self._a(0), self._a(1), self._a(2)
        if n: self.uc.mem_write(d, self._rd(s, n))
        return d
    def _strlen(self): return len(self._cstr(self._a(0)).encode())
    def _xmm0(self): return self.uc.reg_read(UC_X86_REG_XMM0).to_bytes(16, 'little')
    def _ldexpf(self):
        x = struct.unpack('<f', self._xmm0()[:4])[0]; e = struct.unpack('<i', struct.pack('<I', self._a(0) & 0xFFFFFFFF))[0]
        try: r = math.ldexp(x, e)
        except OverflowError: r = math.copysign(math.inf, x)
        return ('xmm', struct.pack('<f', r))
    def _strtod(self):
        s = self._cstr(self._a(0)); end = self._a(1)
        import re
        m = re.match(r'\s*[-+]?(\d+\.?\d*([eE][-+]?\d+)?|\.\d+([eE][-+]?\d+)?|inf|nan)', s, re.I)
        v = float(m.group(0)) if m else 0.0
        if end: self.uc.mem_write(end, struct.pack('<Q', self._a(0) + (m.end() if m else 0)))
        return ('xmm', struct.pack('<d', v))
    def _abort(self): raise RuntimeError('stack check failed inside decoder')
    def _missing(self, n): raise RuntimeError(f'decoder called unsupported import {n}')

    def _vsnprintf_chk(self):
        buf, maxlen, fmt, ap = self._a(0), self._a(1), self._cstr(self._a(4)), self._a(5)
        gp, fp, ovf, reg = struct.unpack('<IIQQ', self._rd(ap, 24))
        st = {'gp': gp, 'fp': fp, 'ovf': ovf}
        def nint():
            if st['gp'] < 48: v = self._rd(reg + st['gp'], 8); st['gp'] += 8
            else: v = self._rd(st['ovf'], 8); st['ovf'] += 8
            return struct.unpack('<q', v)[0]
        def ndbl():
            if st['fp'] < 176: v = self._rd(reg + st['fp'], 8); st['fp'] += 16
            else: v = self._rd(st['ovf'], 8); st['ovf'] += 8
            return struct.unpack('<d', v)[0]
        out, i = [], 0
        while i < len(fmt):
            ch = fmt[i]
            if ch != '%': out.append(ch); i += 1; continue
            j = i + 1; spec = '%'
            while fmt[j] in '-+ #0': spec += fmt[j]; j += 1
            while fmt[j].isdigit(): spec += fmt[j]; j += 1
            prec = None
            if fmt[j] == '.':
                j += 1
                if fmt[j] == '*': prec = nint() & 0xFFFFFFFF; prec = prec - (1 << 32) if prec >= 1 << 31 else prec; j += 1
                else:
                    p = ''
                    while fmt[j].isdigit(): p += fmt[j]; j += 1
                    prec = int(p or 0)
            while fmt[j] in 'hlLqjzt': j += 1
            conv = fmt[j]; j += 1
            if prec is not None: spec += f'.{prec}'
            if conv in 'gGfFeE': out.append((spec + conv) % ndbl())
            elif conv in 'di': out.append((spec + 'd') % nint())
            elif conv in 'uxX':
                v = nint() & 0xFFFFFFFFFFFFFFFF
                out.append((spec + ('d' if conv == 'u' else conv)) % v)
            elif conv == 'c': out.append(chr(nint() & 0xFF))
            elif conv == 's': out.append(self._cstr(nint()))
            elif conv == '%': out.append('%')
            else: raise RuntimeError(f'unsupported format %{conv}')
            i = j
        s = ''.join(out).replace('inf', 'inf').encode()
        if maxlen:
            w = s[:maxlen - 1] + b'\0'; self.uc.mem_write(buf, w)
        return len(s)

    # ---------- public API ----------
    def _drain(self):
        recs, i, b = [], 0, self.pending
        while i + 3 <= len(b):
            t, n = b[i], struct.unpack_from('<H', b, i + 1)[0]
            if i + 3 + n > len(b): break
            recs.append((t, b[i + 3:i + 3 + n].decode(errors='replace').rstrip('\n'))); i += 3 + n
        del b[:i]
        return recs

    def feed(self, packet: bytes):
        recs, pos = [], 0
        while pos < len(packet):
            chunk = packet[pos:pos + 4096]
            self.uc.mem_write(self.inbuf, chunk)
            rc = self.call('ddp_feed', self.state, self.inbuf, len(chunk), self.scratch, self.outbuf, self.cap, self.scratch + 8)
            used, wrote = struct.unpack('<QQ', self._rd(self.scratch, 16))
            if wrote: self.pending += self._rd(self.outbuf, min(wrote, self.cap))
            recs += self._drain()
            if rc != 0 or used == 0: break
            pos += used
        return recs

    def flush(self):
        self.call('ddp_flush', self.state, self.outbuf, self.cap, self.scratch + 8)
        wrote = struct.unpack('<Q', self._rd(self.scratch + 8, 8))[0]
        if wrote: self.pending += self._rd(self.outbuf, min(wrote, self.cap))
        return self._drain()
