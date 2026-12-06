// Spoken cues: each event is spoken at most once (by key), and cues are rate limited so they never pile up.
// The page decides *what* to say; this module decides *whether* to say it. Output is pluggable:
// speechSynthesis in a browser, {cmd:"say", text} to the Android app (which has TextToSpeech).
(function (root) {
  const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
  class Cues {
    constructor(out, opts = {}) {
      this.out = out || (() => {});
      this.minGap = opts.minGap ?? 3.5;   // seconds between ordinary cues
      this.said = new Set(); this.last = -Infinity; this.muted = false; this.log = [];
    }
    // urgent cues (rack it) skip the rate limit; ordinary ones are dropped if another cue was just spoken
    say(key, text, now, urgent = false) {
      if (this.said.has(key)) return false;
      if (!urgent && now - this.last < this.minGap) return false;
      this.said.add(key);                  // a muted cue counts as said, so unmuting doesn't replay old ones
      if (this.muted) return false;
      this.last = now; this.log.push([now, text]); this.out(text); return true;
    }
    static repsLeft(n) { return n <= 0 ? 'Near failure' : n === 1 ? 'One rep left' : `${WORDS[n] || n} reps left`; }
    static num(n) { return WORDS[n] || String(n); }
  }
  if (typeof module !== 'undefined') module.exports = Cues; else root.Cues = Cues;
})(this);
