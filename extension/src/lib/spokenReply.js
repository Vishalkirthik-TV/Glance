const normalize = (text) => text.toLowerCase().trim().replace(/[.!?,]+$/g, "").trim().replace(/\s+/g, " ");

export function spokenReply(transcript, options) {
  const text = normalize(transcript);
  if (!text) return undefined;
  if (!options) {
    if (text === "yes" || text === "yes please") return true;
    if (text === "no" || text === "no thanks" || text === "no thank you") return false;
    return undefined;
  }

  const exact = options.find((option) => normalize(option) === text);
  if (exact !== undefined) return exact;
  const numbered = /^(?:option|number) (\d+|one|two|three|four)$/.exec(text);
  if (numbered) {
    const spokenNumbers = ["one", "two", "three", "four"];
    const index = /^\d+$/.test(numbered[1]) ? Number(numbered[1]) - 1 : spokenNumbers.indexOf(numbered[1]);
    return options[index];
  }
  return transcript.trim();
}
