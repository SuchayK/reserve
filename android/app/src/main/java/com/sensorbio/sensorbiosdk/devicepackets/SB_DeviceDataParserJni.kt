@file:Suppress("ClassName", "FunctionName")

package com.sensorbio.sensorbiosdk.devicepackets

import java.nio.ByteBuffer

/**
 * JNI binding for Sensor Bio's raw-packet parser (libdevicedataparserjni.so from their public Android SDK 4.3.1).
 * The native library registers its functions under this exact class name, so the package and the
 * signatures must match the SDK's own SB_DeviceDataParserJni.
 */
object SB_DeviceDataParserJni {
    init {
        System.loadLibrary("devicedataparserjni")
    }

    external fun nativeAllocate(): Long
    external fun nativeFree(handle: Long)
    external fun nativeInit(handle: Long)
    external fun nativeRestore(handle: Long, state: ByteArray): Boolean
    external fun nativeSave(handle: Long): ByteArray?
    /** result[0] = input bytes consumed, result[1] = output bytes written. Returns <0 on error, 0 when done. */
    external fun nativeFeed(handle: Long, input: ByteBuffer, offset: Int, length: Int, output: ByteBuffer, result: IntArray): Int
    external fun nativeFlush(handle: Long, output: ByteBuffer, result: IntArray): Int
    external fun nativeWarnings(handle: Long): Int
    external fun nativeClearWarnings(handle: Long)
    external fun nativeTypeName(type: Int): String?
    external fun nativeHeader(type: Int): String?
    external fun nativeMinOutputCapacity(): Int
}
