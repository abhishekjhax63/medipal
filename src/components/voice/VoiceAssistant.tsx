/**
 * Medi Voice — the globally mounted assistant.
 *
 * Rendered once, outside the animated route container, so the microphone button
 * never unmounts during a page transition and an in-flight conversation is not
 * lost when the user moves between screens. Hidden on the public tracking view,
 * which is a standalone page for someone else's device.
 */

import { VoiceDock } from "@/components/voice/VoiceDock";
import { VoicePanel } from "@/components/voice/VoicePanel";

export function VoiceAssistant() {
  return (
    <>
      <VoicePanel />
      <VoiceDock />
    </>
  );
}
