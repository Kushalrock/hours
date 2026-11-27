package com.hours.app

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * One listening session with the Android speech recognizer. It prefers the on-device recognizer
 * (Android 12 and later) and asks the standard recognizer to stay offline where it can, so speech
 * does not leave the phone when a local model is installed. Must be used on the main thread.
 */
class Speech(
    private val context: Context,
    private val language: String?,
    private val onResult: (text: String, alternatives: List<String>) -> Unit,
    private val onError: (message: String) -> Unit,
) {
    private var recognizer: SpeechRecognizer? = null
    private var finished = false

    fun start() {
        val onDevice = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        if (!onDevice && !SpeechRecognizer.isRecognitionAvailable(context)) {
            finish { onError("Speech recognition is not available on this device.") }
            return
        }
        run(onDevice)
    }

    fun stop() {
        recognizer?.stopListening()
    }

    fun cancel() {
        finished = true
        destroy()
    }

    private fun run(onDevice: Boolean) {
        destroy()
        val rec = if (onDevice && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } else {
            SpeechRecognizer.createSpeechRecognizer(context)
        }
        recognizer = rec
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        language?.takeIf { it.isNotBlank() }?.let { intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, it) }

        rec.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle?) {
                val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
                finish { onResult(list.firstOrNull().orEmpty(), list) }
            }

            override fun onError(error: Int) {
                // The on-device model may be missing for this language; fall back once.
                if (onDevice && error in FALLBACK_ERRORS) {
                    run(false)
                    return
                }
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                        finish { onResult("", emptyList()) }
                    else -> finish { onError(describe(error)) }
                }
            }

            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        rec.startListening(intent)
    }

    private fun finish(block: () -> Unit) {
        if (finished) return
        finished = true
        destroy()
        block()
    }

    private fun destroy() {
        recognizer?.destroy()
        recognizer = null
    }

    companion object {
        // ERROR_LANGUAGE_NOT_SUPPORTED (12), ERROR_LANGUAGE_UNAVAILABLE (13), ERROR_SERVER, ERROR_CLIENT.
        private val FALLBACK_ERRORS = setOf(12, 13, SpeechRecognizer.ERROR_SERVER, SpeechRecognizer.ERROR_CLIENT)

        private fun describe(error: Int) = when (error) {
            SpeechRecognizer.ERROR_AUDIO -> "Could not record audio."
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is needed."
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech recognition needs a connection on this device."
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The speech recognizer is busy."
            else -> "Speech recognition failed ($error)."
        }

        fun available(context: Context): Boolean =
            SpeechRecognizer.isRecognitionAvailable(context) ||
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(context))
    }
}
