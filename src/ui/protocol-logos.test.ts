import { expect, it } from "vitest";
import { protocolLogo } from "./protocol-logos.ts";

it("has a distinct bundled logo for each known protocol", () => {
    const names = [
        "Beeper",
        "Discord",
        "Google Chat",
        "Google Messages",
        "Instagram",
        "LinkedIn",
        "Messenger",
        "Signal",
        "Slack",
        "Telegram",
        "WeChat",
        "WhatsApp",
        "X",
    ];
    const logos = names.map(protocolLogo);
    for (const logo of logos) expect(logo).toMatch(/^(?:data:image\/svg\+xml,|\/(?!\/).+\.svg$)/);
    expect(new Set(logos).size).toBe(names.length);
});

it("normalizes names and keeps the fallback for an unknown or missing network", () => {
    expect(protocolLogo("  WHATSAPP ")).toBe(protocolLogo("WhatsApp"));
    expect(protocolLogo("constructor")).toBeUndefined();
    expect(protocolLogo()).toBeUndefined();
});
