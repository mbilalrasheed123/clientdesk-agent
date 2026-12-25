import type { Lang } from "./types.ts";

const URDU_WORDS = /\b(kya|kia|hai|hain|mujhe|mujhay|aap|apka|chahiye|karna|karo|batao|kitna|kitni|banwani|banwana|shukriya|theek|acha|kal|abhi|nahi|haan|ji|aj|aaj|wala|wali|bhai|yaar|yar|salam|assalamualaikum|kerte|kaam|dekhi|tune|kahn|kahan|kerni|karni|silsilay|silsily)\b/i;

export function detectLanguage(text: string): Lang {
  return URDU_WORDS.test(text) || /[\u0600-\u06FF]/.test(text) ? "roman-urdu" : "english";
}
