export type Lang = "roman-urdu" | "english";
export type Score = "hot" | "warm" | "cold";
export type LeadStatus = "new" | "qualifying" | "quoted" | "approved" | "sent" | "rejected" | "closed" | "spam";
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
  source?: string; // demo | gmail | inquiry | campaign
  archived?: boolean;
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

export interface KbEntry {
  id: number; title: string; content: string; tags: string;
  createdAt: string; updatedAt: string;
}
export interface ReplyTemplate {
  id: number; name: string; language: Lang; category: string; body: string;
  createdAt: string; updatedAt: string;
}
export interface LeadEvent {
  id: number; leadId: number | null; email: string; kind: string; summary: string; createdAt: string;
}
export interface ReminderDraft {
  id: number; leadId: number; followupId: number; body: string;
  status: "draft" | "sent" | "rejected"; createdAt: string; updatedAt: string;
}

export type CampaignStatus = "draft" | "approved" | "sending" | "sent" | "paused";
export type RecipientStatus = "pending" | "sent" | "failed" | "bounced" | "replied" | "opted_out" | "skipped";
export interface CampaignRecipientInput { email: string; name?: string; company?: string; business?: string; city?: string; website?: string; source?: string; problem?: string; }
export interface Campaign {
  id: number; name: string; subject: string; bodyTemplate: string;
  status: CampaignStatus; dailyLimit: number; batchSize: number; delaySeconds: number;
  kind?: string; parentCampaignId?: number | null;
  createdAt: string; updatedAt: string; approvedAt: string | null;
}
export interface CampaignRecipient {
  id: number; campaignId: number; email: string; name: string; company: string;
  business: string; city: string; website?: string; source?: string; problem?: string;
  draftSource?: string; status: RecipientStatus; draftSubject: string;
  draftBody: string; error: string | null; sentAt: string | null; repliedAt: string | null; bouncedAt?: string | null;
  leadId: number | null; createdAt: string; updatedAt: string;
}
