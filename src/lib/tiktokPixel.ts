export const TIKTOK_PIXEL_ID = "DCGNANBC77U4IHGHEC20";
const CURRENCY = "PKR";

type TikTokItem = {
  id: string;
  quantity: number;
  item_price: number;
  name?: string;
};

declare global {
  interface Window {
    ttq?: {
      page: () => void;
      track: (event: string, params?: Record<string, unknown>, options?: Record<string, unknown>) => void;
      identify: (data: Record<string, string>) => void;
    };
  }
}

function ready() {
  return typeof window !== "undefined" && typeof window.ttq?.track === "function";
}

export function ttqPage() {
  if (!ready()) return;
  window.ttq!.page();
}

/** Sends a TikTok event with the given parameters as they are. */
export function ttqEvent(event: string, params?: Record<string, unknown>) {
  if (!ready()) return;
  window.ttq!.track(event, params);
}

/** Sends a TikTok standard event with product contents, value and currency. */
export function ttqTrack(event: string, items: TikTokItem[], extra?: Record<string, unknown>, eventId?: string) {
  if (!ready()) return;
  const params: Record<string, unknown> = {
    contents: items.map((item) => ({
      content_id: item.id,
      content_type: "product",
      content_name: item.name,
      quantity: item.quantity,
      price: item.item_price,
    })),
    content_type: "product",
    value: items.reduce((sum, item) => sum + item.item_price * item.quantity, 0),
    currency: CURRENCY,
    ...extra,
  };
  if (eventId) window.ttq!.track(event, params, { event_id: eventId });
  else window.ttq!.track(event, params);
}

/** TikTok hashes these in the browser before sending. Phone must be E.164 (+92...). */
export function ttqIdentify(user: { email?: string; phone?: string; externalId?: string }) {
  if (!ready()) return;
  const data: Record<string, string> = {};
  if (user.email) data.email = user.email;
  if (user.phone) data.phone_number = `+${user.phone}`;
  if (user.externalId) data.external_id = user.externalId;
  if (Object.keys(data).length) window.ttq!.identify(data);
}
