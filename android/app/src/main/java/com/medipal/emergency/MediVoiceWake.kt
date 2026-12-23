package com.medipal.emergency

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * MEDIPAL · optional "Hey MEDIPAL" wake word (native Android only).
 *
 * Honesty contract — this is deliberately the *conservative* version of the
 * feature, and the code below is the whole of it:
 *
 *  - It listens **only while the app is on screen and the user has switched the
 *    toggle on**. [pause] is called the moment the activity leaves the
 *    foreground, so it cannot record a conversation in the background and it
 *    cannot run while the phone is locked. The web app cannot do this at all and
 *    MEDIPAL does not claim it can — `voiceCapabilities.wakeWord` is
 *    `"tap_to_talk"`.
 *  - It uses the platform's own [SpeechRecognizer]; no third-party wake-word
 *    engine or bundled model is added. Depending on the device that recogniser
 *    may run on-device or against the recognition service the user configured in
 *    Android settings — MEDIPAL never receives the audio and never stores it.
 *  - It never acts by itself. It reports what it heard; the caller decides. A
 *    detected emergency opens the existing confirmation countdown, which the
 *    user must still confirm.
 *
 * The listener alternates between two short phases:
 *
 *   WAKE    — waiting for the wake phrase. Partial results are accepted so the
 *             response feels immediate.
 *   COMMAND — the wake phrase was heard; the next *complete* phrase is taken as
 *             the command. Partial results are ignored here so a half-finished
 *             sentence can never be acted on.
 */
class MediVoiceWake(
    private val context: Context,
    private val onWakeWord: () -> Unit,
    private val onCommand: (spoken: String) -> Unit,
) : RecognitionListener {

    private enum class Phase { WAKE, COMMAND }

    private val handler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var phase = Phase.WAKE
    private var listening = false

    /** The user's choice, remembered across a short trip to the background. */
    private var wanted = false

    /** True when this device actually has a speech recognition service. */
    val isAvailable: Boolean
        get() = SpeechRecognizer.isRecognitionAvailable(context)

    /** True while the toggle is on. */
    val isEnabled: Boolean
        get() = wanted

    /** True when the microphone is open right now — drives the visible indicator. */
    val isListening: Boolean
        get() = wanted && listening

    /** Switches the wake word on. Must be called after RECORD_AUDIO is granted. */
    fun start() {
        if (!isAvailable) return
        wanted = true
        if (recognizer == null) {
            // SpeechRecognizer must be created on the main thread. Every caller in
            // this app is an Activity callback, so this is always the main thread.
            recognizer = SpeechRecognizer.createSpeechRecognizer(context).apply {
                setRecognitionListener(this@MediVoiceWake)
            }
        }
        beginSession()
    }

    /** The activity went to the background: release the microphone, keep the choice. */
    fun pause() {
        cancelSession()
    }

    /** The activity is visible again: resume the user's choice. */
    fun resume() {
        if (wanted && !listening) beginSession()
    }

    /** The user switched it off: release the microphone and forget the choice. */
    fun stop() {
        wanted = false
        phase = Phase.WAKE
        cancelSession()
    }

    // ---- session loop ---------------------------------------------------------

    private fun beginSession() {
        val engine = recognizer ?: return
        if (listening) return
        listening = true
        runCatching { engine.startListening(listenIntent()) }
            .onFailure { listening = false }
    }

    private fun cancelSession() {
        listening = false
        handler.removeCallbacksAndMessages(null)
        recognizer?.let { engine -> runCatching { engine.cancel() } }
    }

    /**
     * A short, fixed pause between sessions. Without it a silent room would
     * restart the recogniser in a tight loop, which is both rude to the battery
     * and a poor listening indicator.
     */
    private fun scheduleRestart() {
        listening = false
        if (!wanted) return
        handler.postDelayed({ if (wanted) beginSession() }, RESTART_DELAY_MS)
    }

    private fun listenIntent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, phase == Phase.WAKE)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 4)
        // "Hey MEDIPAL" is usually said with an Indian accent, so the Indian
        // English tag is a better default here than the device locale — and it is
        // the same locale the web assistant uses for English.
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
    }

    private fun matchesWake(candidate: String): Boolean {
        val lower = candidate.lowercase(Locale.ROOT)
        return WAKE_PHRASES.any { lower.contains(it) }
    }

    /** Handles one bundle of candidates. Returns true when the session was consumed. */
    private fun scan(candidates: List<String>?): Boolean {
        val best = candidates?.firstOrNull { it.isNotBlank() } ?: return false
        return when (phase) {
            Phase.WAKE -> {
                if (!matchesWake(best)) return false
                phase = Phase.COMMAND
                cancelSession()
                onWakeWord()
                scheduleRestart()
                true
            }
            Phase.COMMAND -> {
                phase = Phase.WAKE
                cancelSession()
                onCommand(best)
                scheduleRestart()
                true
            }
        }
    }

    // ---- RecognitionListener (every callback arrives on the main thread) ------

    override fun onReadyForSpeech(params: Bundle?) = Unit
    override fun onBeginningOfSpeech() = Unit
    override fun onRmsChanged(rmsdB: Float) = Unit
    override fun onBufferReceived(buffer: ByteArray?) = Unit
    override fun onEndOfSpeech() = Unit
    override fun onEvent(eventType: Int, params: Bundle?) = Unit

    override fun onPartialResults(partialResults: Bundle?) {
        // Only meaningful while waiting for the wake phrase. If the wake phrase
        // is not there yet, the session is left open rather than restarted.
        if (phase != Phase.WAKE) return
        scan(partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION))
    }

    override fun onResults(results: Bundle?) {
        if (scan(results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION))) return
        scheduleRestart()
    }

    override fun onError(error: Int) {
        // ERROR_NO_MATCH and ERROR_SPEECH_TIMEOUT are the normal "nothing was
        // said" outcomes of a short session, not failures. Every code simply
        // ends the session; the loop restarts it behind the fixed pause.
        scheduleRestart()
    }

    companion object {
        /**
         * Spoken forms accepted as the wake phrase. Kept small and explicit —
         * a wake word that fires on half a sentence is worse than none.
         */
        private val WAKE_PHRASES = listOf("hey medipal", "hey medi pal", "hi medipal", "medi pal")

        private const val RESTART_DELAY_MS = 500L
    }
}
