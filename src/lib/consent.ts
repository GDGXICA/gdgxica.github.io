export const PRIVACY_POLICY_VERSION = "2026-12-23";

export const PRIVACY_POLICY_DATE_LABEL = "23 de diciembre de 2026";

export const CONTACT_EMAIL = "aalvaropc@gmail.com";

export const CONSENT_LINKS = {
  gdgEventTerms: "https://gdg.community.dev/participation-terms/",
  googlePrivacy: "https://policies.google.com/privacy",
  codeOfConduct:
    "https://www.google.com/events/policy/anti-harassmentpolicy.html",
  gdgIcaPrivacy: "/privacy-policy/",
} as const;

export interface ConsentItem {
  id:
    | "consentGdgTerms"
    | "consentGooglePrivacy"
    | "consentCodeOfConduct"
    | "consentDataProcessing"
    | "consentAgeAttested";
  label: string;
  linkLabel?: string;
  href?: string;
}

export const CONSENT_ITEMS: readonly ConsentItem[] = [
  {
    id: "consentGdgTerms",
    label: "He leído y acepto las",
    linkLabel: "Condiciones de Participación en los eventos GDG",
    href: CONSENT_LINKS.gdgEventTerms,
  },
  {
    id: "consentGooglePrivacy",
    label:
      "Acepto que Google use la información que le proporcione en relación con los eventos de Google Developer Groups, conforme a la",
    linkLabel: "Política de Privacidad de Google",
    href: CONSENT_LINKS.googlePrivacy,
  },
  {
    id: "consentCodeOfConduct",
    label: "Me comprometo a cumplir el",
    linkLabel: "Código de Conducta de los eventos GDG",
    href: CONSENT_LINKS.codeOfConduct,
  },
  {
    id: "consentDataProcessing",
    label:
      "Autorizo a GDG Ica a tratar mis datos para emitir mi credencial y trasladar mi inscripción al panel oficial, según la",
    linkLabel: "Política de Privacidad de GDG Ica",
    href: CONSENT_LINKS.gdgIcaPrivacy,
  },
  {
    id: "consentAgeAttested",
    label:
      "Soy mayor de edad o cuento con la autorización de mi padre, madre o apoderado para participar.",
  },
] as const;

export const CONSENT_IDS = CONSENT_ITEMS.map((c) => c.id);

export function missingConsentMessage(id: string): string {
  const item = CONSENT_ITEMS.find((c) => c.id === id);
  if (!item) return "Falta aceptar una de las condiciones";
  return `Falta aceptar: ${item.linkLabel ?? item.label}`;
}
