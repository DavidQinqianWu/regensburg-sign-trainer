// Prefer the displayed text when the device offers no local German voice.
export function speakInstruction(text: string) {
  if (
    typeof speechSynthesis === "undefined" ||
    typeof SpeechSynthesisUtterance === "undefined"
  )
    return false;
  const voice = speechSynthesis
    .getVoices()
    .find((v) => v.localService && /^de(-|_|$)/i.test(v.lang));
  if (!voice) return false;
  const message = new SpeechSynthesisUtterance(text);
  message.lang = voice.lang;
  message.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(message);
  return true;
}
export function stopInstruction() {
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}
