import { z } from "zod";

const DNI_RE = /^\d{8}$/;

const GITHUB_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

const JPEG_DATAURL_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

export const MAX_PHOTO_DATAURL_CHARS = 300_000;
export const MAX_CREDENTIAL_DATAURL_CHARS = 620_000;

export const KNOWN_POLICY_VERSIONS = [
  "2026-08-01",
  "2026-12-01",
  "2026-12-23",
] as const;

const NAME_CHARS_RE = /^[\p{L}\p{M}\p{Zs}.'’´`-]+$/u;

const DOTTED_WORD_RE = /\.(?!$|\p{Zs}|\p{L}\p{M}*(?:$|\p{Zs}|\.))/u;

const personName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine(
    (name) => NAME_CHARS_RE.test(name) && !DOTTED_WORD_RE.test(name),
    "El nombre solo admite letras, espacios, apóstrofos, guiones e iniciales"
  );

export const credentialCreateSchema = z
  .object({
    submissionId: z.string().uuid(),
    firstName: personName,
    lastName: personName,
    dni: z.string().trim().regex(DNI_RE),
    email: z.string().trim().toLowerCase().email().max(254),
    company: z.string().trim().max(120).default(""),
    githubUsername: z
      .string()
      .trim()
      .regex(GITHUB_RE)
      .max(39)
      .nullable()
      .default(null),

    heardAbout: z.enum([
      "redes_sociales",
      "amigo_colega",
      "universidad",
      "meetup",
      "otro",
    ]),
    heardAboutOther: z.string().trim().max(120).default(""),
    yearsExperience: z.enum(["menos_1", "1_2", "3_5", "6_10", "mas_10"]),
    googleToolsLevel: z.enum(["ninguna", "basica", "intermedia", "avanzada"]),

    consentGdgTerms: z.literal(true),
    consentGooglePrivacy: z.literal(true),
    consentCodeOfConduct: z.literal(true),
    consentDataProcessing: z.literal(true),
    consentAgeAttested: z.literal(true),
    consentPolicyVersion: z.enum(KNOWN_POLICY_VERSIONS),

    avatarKind: z.enum(["photo", "mascot"]),
    mascotId: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .nullable()
      .default(null),
    photoDataUrl: z
      .string()
      .regex(JPEG_DATAURL_RE)
      .max(MAX_PHOTO_DATAURL_CHARS)
      .nullable()
      .default(null),
    credentialImageDataUrl: z
      .string()
      .regex(JPEG_DATAURL_RE)
      .max(MAX_CREDENTIAL_DATAURL_CHARS)
      .nullable()
      .default(null),
  })
  .strict()
  .refine((v) => (v.avatarKind === "photo" ? !!v.photoDataUrl : !!v.mascotId), {
    path: ["avatarKind"],
    message: "Falta la foto o la mascota para el tipo de avatar elegido",
  })
  .refine((v) => v.heardAbout !== "otro" || v.heardAboutOther.length > 0, {
    path: ["heardAboutOther"],
    message: "Cuentanos como te enteraste",
  });

export const credentialBevyStatusSchema = z
  .object({
    status: z.enum(["pending", "loaded", "not_found", "discarded"]),
    ticketNumber: z.string().trim().max(100).nullable().default(null),
    note: z.string().trim().max(300).nullable().default(null),
  })
  .strict();

export const credentialPhotoModerationSchema = z
  .object({
    action: z.enum(["approve", "remove"]),
    reason: z.string().trim().max(200).default(""),
  })
  .strict();

export const credentialImageSchema = z
  .object({
    credentialImageDataUrl: z
      .string()
      .regex(JPEG_DATAURL_RE)
      .max(MAX_CREDENTIAL_DATAURL_CHARS),
  })
  .strict();

export const credentialReminderSchema = z
  .object({
    credentialIds: z.array(z.string().min(1).max(200)).min(1).max(500),
  })
  .strict();

export const emailTransportSchema = z
  .object({
    transport: z.enum(["gmail", "resend"]),
  })
  .strict();

export type CredentialCreateInput = z.infer<typeof credentialCreateSchema>;
export type EmailTransportInput = z.infer<typeof emailTransportSchema>;
export type CredentialReminderInput = z.infer<typeof credentialReminderSchema>;
export type CredentialImageInput = z.infer<typeof credentialImageSchema>;
export type CredentialBevyStatusInput = z.infer<
  typeof credentialBevyStatusSchema
>;
export type CredentialPhotoModerationInput = z.infer<
  typeof credentialPhotoModerationSchema
>;
