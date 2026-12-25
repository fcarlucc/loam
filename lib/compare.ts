// The longest question a comparison takes, in characters: the page says so before sending, the server refuses more.
export const QUESTION_MAX = 20_000;
export const QUESTION_TOO_LONG = `This question is too long. The limit is ${QUESTION_MAX.toLocaleString("en-US")} characters.`;
