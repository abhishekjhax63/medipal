package com.medipal.emergency

import java.util.Locale

/**
 * MEDIPAL · the local emergency command fallback (native Android).
 *
 * This is the Kotlin counterpart of `src/voice/emergencyIntent.ts`. §5 requires
 * that emergency actions must not depend on the AI provider, so the wake-word
 * command is matched entirely on-device, with no network call at all. When it
 * fires, the existing confirmation countdown opens; the user must still confirm.
 *
 * Design rules, identical to the web matcher:
 *  - No false negatives on the obvious cases ("help me", "mujhe madad chahiye",
 *    "ambulance chahiye", "mera accident ho gaya").
 *  - No false positives on ordinary requests ("hospital dikhao", "find a doctor").
 *    A weak phrase only fires with an urgency word or a second weak phrase.
 *  - No fabricated outcome. The match only decides *which screen to open*; it
 *    never claims an alert was sent or an ambulance dispatched.
 *
 * Deliberately free of Android framework types so it can be reasoned about and
 * (if ever compiled) tested on its own.
 */

enum class EmergencyKind { MEDICAL, ACCIDENT, AMBULANCE, CONTACTS, HELP }

data class EmergencyIntent(
    val emergency: Boolean,
    val kind: EmergencyKind?,
    /** The literal phrase that matched, shown to the user. */
    val matched: String?,
) {
    companion object {
        val NONE = EmergencyIntent(emergency = false, kind = null, matched = null)
    }
}

private class Rule(val kind: EmergencyKind, val strong: List<String>, val weak: List<String>)

/**
 * Ordered by urgency: a medical emergency outranks an accident report, which
 * outranks a bare request for transport. The first rule that fires wins.
 */
private val RULES: List<Rule> = listOf(
    Rule(
        EmergencyKind.MEDICAL,
        strong = listOf(
            "chest pain", "heart attack", "seene mein dard", "seene me dard", "chhati mein dard",
            "saans nahi", "saans nahin", "cannot breathe", "can't breathe", "cant breathe",
            "breathing problem", "saans phul", "dam ghut", "unconscious", "behosh", "बेहोश",
            "bleeding heavily", "khoon beh", "khoon ruk nahi", "severe bleeding", "stroke",
            "paralysis", "seizure", "mirgi", "fits aa", "overdose", "poison", "zeher",
            "suicide", "khatam karna", "jaan dena", "heart problem", "dil ka daura",
            "सीने में दर्द", "सांस नहीं", "खून बह", "दिल का दौरा",
        ),
        weak = listOf("bahut dard", "very bad pain", "severe pain", "unwell", "tabiyat kharab", "beemar"),
    ),
    Rule(
        EmergencyKind.ACCIDENT,
        strong = listOf(
            "accident", "durghatna", "takkar", "collision", "car crash", "bike crash", "road accident",
            "gaadi takra", "gaadi palat", "met with an accident", "hit by a", "fell down the stairs",
            "अक्सीडेंट", "दुर्घटना", "टक्कर", "गाड़ी पलट",
        ),
        weak = listOf("gir gaya", "fell down", "chot lag", "injured", "zakhm", "fracture", "haddi tut"),
    ),
    Rule(
        EmergencyKind.AMBULANCE,
        strong = listOf(
            "ambulance chahiye", "ambulance bulao", "call an ambulance", "need an ambulance",
            "send an ambulance", "ambulance", "एम्बुलेंस",
        ),
        weak = listOf("hospital le chalo", "hospital le jao", "take me to hospital", "urgent transport"),
    ),
    Rule(
        EmergencyKind.CONTACTS,
        strong = listOf(
            "contacts ko alert", "contact ko alert", "alert my contacts", "alert my family",
            "notify my family", "inform my family", "family ko batao", "family ko inform",
            "sabko batao", "ghar walon ko batao", "emergency contacts ko alert karo",
            "परिवार को बताओ", "संपर्कों को सूचित",
        ),
        weak = listOf("family ko", "contacts ko", "my family", "ghar walon"),
    ),
    Rule(
        EmergencyKind.HELP,
        strong = listOf(
            "help me", "help me please", "i need help", "need help urgently", "emergency help",
            "medical emergency", "mujhe madad chahiye", "mujhe madad chahie", "madad chahiye",
            "bachao", "bacha lo", "sahayata chahiye", "urgent help", "help karo",
            "मदद चाहिए", "बचाओ", "मुझे मदद", "आपातकाल",
        ),
        weak = listOf("help", "madad", "emergency", "urgent", "jaldi", "abhi", "please help"),
    ),
)

/** Words that, alongside a weak phrase, make the request time-critical. */
private val URGENCY = listOf(
    "now", "abhi", "jaldi", "turant", "fast", "quick", "urgent", "immediately", "सीधे", "तुरंत", "जल्दी",
)

/** Ordinary healthcare requests that must never be mistaken for an emergency. */
private val NON_EMERGENCY = listOf(
    "book an appointment", "appointment book", "find a hospital", "hospital dikhao", "hospitals near",
    "nearby hospital", "blood group", "blood bank", "find a doctor", "doctors near", "report",
    "diagnostic", "mri", "ct scan", "test book", "reviews", "opening hours", "timing",
)

/**
 * Keeps letters, numbers and combining marks. `\p{M}` matters: every Devanagari
 * vowel sign is a mark, so stripping them would turn "खून बह" into "ख न बह" and
 * no Hindi phrase could ever match.
 */
private val NON_WORD = Regex("[^\\p{L}\\p{N}\\p{M}\\s]")
private val WHITESPACE = Regex("\\s+")

private fun normalise(text: String): String = text
    .lowercase(Locale.ROOT)
    .replace("’", "")
    .replace("'", "")
    .replace(NON_WORD, " ")
    .replace(WHITESPACE, " ")
    .trim()

/** The longest phrase from [phrases] that occurs in [haystack], or null. */
private fun firstMatch(haystack: String, phrases: List<String>): String? {
    var best: String? = null
    for (phrase in phrases) {
        if (haystack.contains(phrase) && (best == null || phrase.length > best!!.length)) best = phrase
    }
    return best
}

/**
 * The whole matcher. Pure, synchronous and dependency-free, so it runs on the
 * very first frame and works with the network switched off.
 */
fun detectEmergencyIntent(input: String?): EmergencyIntent {
    if (input == null) return EmergencyIntent.NONE
    val text = normalise(input)
    if (text.isEmpty()) return EmergencyIntent.NONE

    val strong = firstMatch(text, RULES.flatMap { it.strong })
    if (strong != null) {
        // "help me" inside "help me find a hospital" is an ordinary request.
        val isGenericHelp = strong == "help me" || strong == "help" || strong == "help karo"
        if (isGenericHelp && firstMatch(text, NON_EMERGENCY) != null) return EmergencyIntent.NONE
        val rule = RULES.firstOrNull { it.strong.contains(strong) }
        return EmergencyIntent(emergency = true, kind = rule?.kind ?: EmergencyKind.HELP, matched = strong)
    }

    val weakHits = RULES.mapNotNull { rule ->
        firstMatch(text, rule.weak)?.let { rule.kind to it }
    }
    if (weakHits.isEmpty()) return EmergencyIntent.NONE

    val urgent = URGENCY.any { word -> text.contains(" $word") || text.startsWith("$word ") || text == word }
    // One weak phrase fires only with an urgency word; two weak phrases corroborate
    // each other. Anything less is an ordinary request, not an emergency.
    if (!urgent && weakHits.size < 2) return EmergencyIntent.NONE
    if (firstMatch(text, NON_EMERGENCY) != null && !urgent) return EmergencyIntent.NONE

    val (kind, matched) = weakHits.first()
    return EmergencyIntent(emergency = true, kind = kind, matched = matched)
}
