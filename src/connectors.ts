import type { Inquiry } from "./types.ts";
import { makeGmailConnector } from "./gmail.ts";

/**
 * Connector boundary. On a Fly Sprite the Google connector holds the API key
 * outside the Sprite; the agent calls through the gateway, key never enters.
 * Mock = demo/local. Sprites stub = real adapter to wire on Day 1 (26 Dec)
 * after Ho connects Google himself. No credentials in this repo, ever.
 */
export interface MailConnector {
  listInquiries(): Promise<Inquiry[]>;
  sendEmail(to: string, subject: string, body: string, threadId?: string): Promise<{ messageId: string }>;
}
export interface CalendarConnector {
  createEvent(title: string, dueAt: string, description: string): Promise<{ eventId: string }>;
}

export class MockMailConnector implements MailConnector {
  inbox: Inquiry[];
  sent: { to: string; subject: string; body: string; threadId?: string }[] = [];
  constructor(inbox: Inquiry[] = []) { this.inbox = inbox; }
  async listInquiries() { return this.inbox; }
  async sendEmail(to: string, subject: string, body: string, threadId?: string) {
    this.sent.push({ to, subject, body, threadId });
    return { messageId: `mock-${this.sent.length}` };
  }
}

export class MockCalendarConnector implements CalendarConnector {
  events: { title: string; dueAt: string; description: string }[] = [];
  async createEvent(title: string, dueAt: string, description: string) {
    this.events.push({ title, dueAt, description });
    return { eventId: `mock-event-${this.events.length}` };
  }
}

/** Real Sprites Google connector adapter — stub until Ho connects on Day 1. */
export class SpritesGoogleConnector implements MailConnector, CalendarConnector {
  async listInquiries(): Promise<Inquiry[]> {
    throw new Error("Sprites Google connector not connected yet — Ho connects Gmail on Day 1 (26 Dec). Use CONNECTOR_MODE=mock for demo.");
  }
  async sendEmail(): Promise<{ messageId: string }> {
    throw new Error("Sprites Google connector not connected yet — send blocked by design.");
  }
  async createEvent(): Promise<{ eventId: string }> {
    throw new Error("Sprites Google connector not connected yet — calendar blocked by design.");
  }
}

export function makeConnectors(mode = process.env.CONNECTOR_MODE ?? "mock", seed: Inquiry[] = []) {
  if (mode === "gmail") {
    // Manual Gmail (OAuth refresh token from env). Hack-mas connector
    // requirement is met separately by the Gemini Sprites connector.
    // Calendar stays mock until Google Workspace connector / manual
    // Calendar wiring; followup records are still created.
    return { mail: makeGmailConnector(), calendar: new MockCalendarConnector() };
  }
  if (mode === "sprites") {
    const c = new SpritesGoogleConnector();
    return { mail: c as MailConnector, calendar: c as CalendarConnector };
  }
  return { mail: new MockMailConnector(seed), calendar: new MockCalendarConnector() };
}
