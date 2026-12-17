/**
 * Friendly names for the API's models. Generated from invitehook's public OpenAPI document
 * (`pnpm gen`), so they follow the API exactly.
 */
import type { components, operations } from "./generated/openapi.js";

type S = components["schemas"];

export type EntryStatus = S["EntryStatus"];
export type AccessStatus = S["AccessStatus"];
export type JoinStatus = S["JoinAccepted"]["status"];
export type JsonObject = S["JsonObject"];

export type JoinRequest = S["JoinRequest"];
export type JoinResult = S["JoinAccepted"];
export type PublicEntry = S["PublicEntry"];

export type AccessRequest = S["AccessRequest"];
export type AccessResponse = S["AccessResult"];

export type Entry = S["EntryDetail"];
export type EntrySummary = S["EntrySummary"];
export type EntryPage = S["EntryPage"];
export type AppliedCode = S["AppliedCode"];
export type ListEntriesParams = NonNullable<operations["listEntries"]["parameters"]["query"]>;

export type Code = S["Code"];
export type CodePage = S["CodePage"];
export type CodeCreate = S["CodeCreate"];
export type CodePatch = S["CodePatch"];
export type CodeUses = S["Uses"];
export type ListCodesParams = NonNullable<operations["listCodes"]["parameters"]["query"]>;

export type Partner = S["Partner"];
export type PartnerPage = S["PartnerPage"];
export type PartnerCreate = S["PartnerCreate"];
export type PartnerPatch = S["PartnerPatch"];
export type PartnerReport = S["PartnerReport"];
export type PartnerReferral = S["Referral"];
export type PartnerReferralPage = S["ReferralPage"];
export type ListPartnersParams = NonNullable<operations["listPartners"]["parameters"]["query"]>;
export type ListPartnerReferralsParams = NonNullable<
  operations["listPartnerReferrals"]["parameters"]["query"]
>;

export type Settings = S["Settings"];
export type SettingsPatch = S["SettingsPatch"];

export type EmailProvider = S["EmailProvider"];
export type EmailProviderName = S["EmailProviderName"];
export type EmailProviderPut = S["EmailProviderPut"];
export type EmailTemplates = S["EmailTemplates"];
export type EmailTestRequest = S["EmailTestRequest"];

export type WebhookDelivery = S["Delivery"];
export type WebhookDeliveryPage = S["DeliveryPage"];
export type WebhookTestSent = S["TestEventSent"];
export type ListDeliveriesParams = NonNullable<operations["listDeliveries"]["parameters"]["query"]>;

export type EntryEvent = S["EntryEvent"];
export type EntryEventData = S["EntryEventData"];
export type TestEvent = S["TestEvent"];
export type EmailFailedEvent = S["EmailFailedEvent"];
/** Every event invitehook posts to your webhook URL, discriminated on `event_type`. */
export type WebhookEvent = EntryEvent | TestEvent | EmailFailedEvent;
export type WebhookEventType = WebhookEvent["event_type"];
/** The event with this `event_type`, e.g. `EventOf<"entry.accepted">`. */
export type EventOf<T extends WebhookEventType> = T extends EntryEvent["event_type"]
  ? EntryEvent & { event_type: T }
  : Extract<WebhookEvent, { event_type: T }>;

export type { components, operations, paths } from "./generated/openapi.js";
