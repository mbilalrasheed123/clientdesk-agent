export type Lang = "roman-urdu" | "english";
export type Score = "hot" | "warm" | "cold";
export type LeadStatus = "new" | "qualifying" | "quoted" | "approved" | "sent" | "rejected" | "closed";
export type QuoteStatus = "draft" | "approved" | "sent" | "rejected";

export interface Inquiry {
  threadId: string;
  fromName: string;
  fromEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
}

export interface Qualification {
  projectType: string | null;
  serviceKey: string | null;
  budget: string | null;
  timeline: string | null;
  city: string | null;
  language: Lang;
  score: Score;
  missing: string[];
  summary: string;
}

export interface Lead {
  id: number;
  name: string;
  email: string;
  project: string | null;
  serviceKey: string | null;
  budget: string | null;
  timeline: string | null;
  city: string | null;
  language: Lang;
  score: Score;
  status: LeadStatus;
  threadId: string;
  summary: string;
  createdAt: string;
  updatedAt: string;
}

export interface Quote {
  id: number;
  leadId: number;
  amount: number;
  currency: string;
  serviceKey: string;
  draftText: string;
  status: QuoteStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Followup {
  id: number;
  leadId: number;
  calendarEventId: string | null;
  dueAt: string;
  title: string;
  done: boolean;
  createdAt: string;
}

export interface Alert {
  id: number;
  leadId: number;
  kind: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface PriceItem {
  key: string;
  label: string;
  amount: number;
  currency: "PKR" | "USD";
}
