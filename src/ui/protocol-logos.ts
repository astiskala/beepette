import beeper from "./protocol-icons/beeper.svg";
import discord from "./protocol-icons/discord.svg";
import googleChat from "./protocol-icons/googlechat.svg";
import googleMessages from "./protocol-icons/googlemessages.svg";
import instagram from "./protocol-icons/instagram.svg";
import linkedIn from "./protocol-icons/linkedin.svg";
import messenger from "./protocol-icons/messenger.svg";
import signal from "./protocol-icons/signal.svg";
import slack from "./protocol-icons/slack.svg";
import telegram from "./protocol-icons/telegram.svg";
import weChat from "./protocol-icons/wechat.svg";
import whatsApp from "./protocol-icons/whatsapp.svg";
import x from "./protocol-icons/x.svg";

const LOGOS = new Map([
    ["beeper", beeper],
    ["discord", discord],
    ["google chat", googleChat],
    ["google messages", googleMessages],
    ["instagram", instagram],
    ["linkedin", linkedIn],
    ["messenger", messenger],
    ["signal", signal],
    ["slack", slack],
    ["telegram", telegram],
    ["wechat", weChat],
    ["whatsapp", whatsApp],
    ["x", x],
]);

/**
 * The logo for the name of a network, if there is one. It goes by the name, as the identifiers of accounts can differ
 * on the same network.
 */
export const protocolLogo = (name?: string): string | undefined => LOGOS.get(name?.trim().toLowerCase() ?? "");
