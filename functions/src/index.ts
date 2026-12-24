import * as admin from "firebase-admin";
import { logger } from "firebase-functions";
import { onRequest } from "firebase-functions/v2/https";
import express from "express";
import cors from "cors";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { GITHUB_TOKEN, GMAIL_USER, GMAIL_APP_PASSWORD } from "./config";
import {
  requirePermission,
  requireAuth,
  requireParticipantAuth,
} from "./middleware/auth";
import { isAllowedOrigin, rejectDisallowedOrigin } from "./middleware/cors";
import { safeError, validateParamId } from "./middleware/validate";
import { verifyAppCheck } from "./middleware/appCheck";
import { auditContext, auditedRead } from "./middleware/auditContext";
import { recordSecurityEvent } from "./utils/securityAudit";
import { validateBody } from "./middleware/validateBody";
import {
  eventSchema,
  speakerSchema,
  sponsorSchema,
  teamMemberSchema,
  locationSchema,
  formSchema,
  formUpdateSchema,
  minigameTemplateSchema,
  minigameInstanceCreateSchema,
  minigameStateSchema,
  minigameJoinSchema,
  minigameQuizAnswerSchema,
  minigameWordHiddenSchema,
  certificateSettingsSchema,
  certificatePeopleCreateSchema,
  certificatePersonUpdateSchema,
  certificateEnqueueSchema,
  certificateCancelSchema,
  certificatePreviewSchema,
  certificateManualSchema,
  checkinImportSchema,
  checkinManualAttendeeSchema,
  credentialCreateSchema,
  credentialImageSchema,
  credentialBevyStatusSchema,
  credentialPhotoModerationSchema,
  credentialReminderSchema,
  emailTransportSchema,
  statsSchema,
  postSchema,
  postImageSchema,
  muralPhotoSchema,
  muralRemovalRequestSchema,
  muralReviewSchema,
  muralTakedownSchema,
  muralSettingsSchema,
  muralUploaderBlockSchema,
} from "./schemas";
import { register } from "./handlers/auth";
import * as events from "./handlers/events";
import * as team from "./handlers/team";
import * as speakers from "./handlers/speakers";
import * as posts from "./handlers/posts";
import * as sponsors from "./handlers/sponsors";
import * as stats from "./handlers/stats";
import * as users from "./handlers/users";
import * as audit from "./handlers/audit";
import * as access from "./handlers/access";
import * as eventStaff from "./handlers/eventStaff";
import * as proposals from "./handlers/proposals";
import * as forms from "./handlers/forms";
import { triggerRebuild } from "./handlers/rebuild";
import * as locations from "./handlers/locations";
import * as minigameTemplates from "./handlers/minigameTemplates";
import * as minigameInstances from "./handlers/minigameInstances";
import * as minigameJoin from "./handlers/minigameJoin";
import { createGuestSession } from "./services/guestSession";
import * as minigameWords from "./handlers/minigameWords";
import * as minigameRoulette from "./handlers/minigameRoulette";
import * as minigameBingo from "./handlers/minigameBingo";
import * as minigameQuiz from "./handlers/minigameQuiz";
import * as minigamePoll from "./handlers/minigamePoll";
import * as eventCertificates from "./handlers/eventCertificates";
import * as checkin from "./handlers/checkin";
import * as credentials from "./handlers/credentials";
import * as mural from "./handlers/mural";
import * as emailSettings from "./handlers/emailSettings";

admin.initializeApp();

const app = express();

const TRUSTED_PROXY_HOPS = 2;
app.set("trust proxy", TRUSTED_PROXY_HOPS);

app.use(rejectDisallowedOrigin);
app.use(
  cors({
    origin: (origin, callback) =>
      callback(null, !origin || isAllowedOrigin(origin)),
    exposedHeaders: ["X-Server-Time-Ms"],
  })
);
app.use(express.json({ limit: "1mb" }));

app.use(auditContext());

function limitExceeded(limiter: string) {
  return (
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
    options: { statusCode: number; message: unknown }
  ) => {
    recordSecurityEvent({
      event: "security.ratelimit.exceeded",
      uid: (req as { user?: { uid?: string } }).user?.uid,
      details: { limiter },
      req,
    });
    res.status(options.statusCode).json(options.message);
  };
}

let warnedMissingIp = false;

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: (req) =>
      req.path === "/api/time" ||
      /^\/api\/events\/[^/]+\/minigames\//.test(req.path)
        ? 10000
        : 300,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
      if (req.ip) return false;
      if (!warnedMissingIp) {
        warnedMissingIp = true;
        logger.warn(
          "req.ip is undefined; perimeter rate limit is being skipped. " +
            "Check the proxy configuration — the per-uid writeLimiter is " +
            "still active."
        );
      }
      return true;
    },
    keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip as string)}`,
    handler: limitExceeded("perimeter"),
    message: { success: false, error: "Too many requests, try again later" },
  })
);

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uid = (req as { user?: { uid?: string } }).user?.uid;
    if (uid) return `u:${uid}`;
    return `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
  },
  handler: limitExceeded("write"),
  message: {
    success: false,
    error: "Too many write requests, slow down",
  },
});

const joinLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 1500,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`,
  handler: limitExceeded("join"),
  message: {
    success: false,
    error: "Demasiados intentos, espera un momento",
  },
});

const quizAnswerLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`,
  handler: limitExceeded("quiz_answer"),
  message: { success: false, error: "Demasiadas respuestas desde esta red" },
});

const ballLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uid = (req as { user?: { uid?: string } }).user?.uid;
    return uid ? `u:${uid}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
  },
  handler: limitExceeded("ball"),
  message: {
    success: false,
    error: "Demasiadas bolas seguidas, espera un momento",
  },
});

const minigameOperateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uid = (req as { user?: { uid?: string } }).user?.uid;
    return uid ? `u:${uid}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
  },
  handler: limitExceeded("minigame_operate"),
  message: {
    success: false,
    error: "Demasiadas acciones seguidas, espera un momento",
  },
});

const claimLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`,
  handler: limitExceeded("claim"),
  message: {
    success: false,
    error: "Demasiados intentos, espera un momento",
  },
});

const credentialLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`,
  handler: limitExceeded("credential"),
  message: {
    success: false,
    error:
      "Demasiados intentos desde esta red. Si estás en una red compartida " +
      "(universidad u oficina), escríbenos a aalvaropc@gmail.com.",
  },
});

const muralUploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`,
  handler: limitExceeded("mural_upload"),
  message: {
    success: false,
    code: "rate_ip",
    error:
      "Hay muchas subidas desde esta red a la vez. Espera unos segundos y " +
      "vuelve a intentarlo.",
  },
});

const muralRequestLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uid = (req as { user?: { uid?: string } }).user?.uid;
    return uid ? `u:${uid}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
  },
  handler: limitExceeded("mural_request"),
  message: {
    success: false,
    error: "Demasiadas peticiones, espera un momento",
  },
});

const muralReviewLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const uid = (req as { user?: { uid?: string } }).user?.uid;
    return uid ? `u:${uid}` : `ip:${ipKeyGenerator(req.ip ?? "unknown")}`;
  },
  handler: limitExceeded("mural_review"),
  message: { success: false, error: "Demasiadas acciones seguidas" },
});

const vid = validateParamId("id");
const vuid = validateParamId("uid");
const slugP = validateParamId("slug");

app.get("/api/time", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ success: true, data: { serverTimeMs: Date.now() } });
});

app.post("/api/auth/register", requireAuth(), register);

app.get("/api/events", requirePermission("events:read"), events.listEvents);
app.get(
  "/api/events/:id",
  requirePermission("events:read"),
  vid,
  events.getEvent
);
app.post(
  "/api/events",
  requirePermission("events:write"),
  writeLimiter,
  validateBody(eventSchema),
  events.createEvent
);
app.put(
  "/api/events/:id",
  requirePermission("events:write"),
  vid,
  writeLimiter,
  validateBody(eventSchema),
  events.updateEvent
);
app.delete(
  "/api/events/:id",
  requirePermission("events:delete"),
  vid,
  writeLimiter,
  events.deleteEvent
);

app.get("/api/team", requirePermission("team:read"), team.listTeam);
app.post(
  "/api/team",
  requirePermission("team:write"),
  writeLimiter,
  validateBody(teamMemberSchema),
  team.addTeamMember
);
app.put(
  "/api/team/:id",
  requirePermission("team:write"),
  vid,
  writeLimiter,
  validateBody(teamMemberSchema),
  team.updateTeamMember
);
app.delete(
  "/api/team/:id",
  requirePermission("team:write"),
  vid,
  writeLimiter,
  team.deleteTeamMember
);

app.get(
  "/api/speakers",
  requirePermission("speakers:read"),
  speakers.listSpeakers
);
app.post(
  "/api/speakers",
  requirePermission("speakers:write"),
  writeLimiter,
  validateBody(speakerSchema),
  speakers.addSpeaker
);
app.put(
  "/api/speakers/:id",
  requirePermission("speakers:write"),
  vid,
  writeLimiter,
  validateBody(speakerSchema),
  speakers.updateSpeaker
);
app.delete(
  "/api/speakers/:id",
  requirePermission("speakers:delete"),
  vid,
  writeLimiter,
  speakers.deleteSpeaker
);

app.get("/api/posts", requirePermission("posts:read"), posts.listPosts);
app.get("/api/posts/:id", requirePermission("posts:read"), vid, posts.getPost);
app.post(
  "/api/posts",
  requirePermission("posts:write"),
  writeLimiter,
  validateBody(postSchema),
  posts.createPost
);
app.put(
  "/api/posts/:id",
  requirePermission("posts:write"),
  vid,
  writeLimiter,
  validateBody(postSchema),
  posts.updatePost
);
app.delete(
  "/api/posts/:id",
  requirePermission("posts:delete"),
  vid,
  writeLimiter,
  posts.deletePost
);
app.post(
  "/api/posts/images",
  requirePermission("posts:write"),
  writeLimiter,
  validateBody(postImageSchema),
  posts.uploadPostImage
);

app.get(
  "/api/sponsors",
  requirePermission("sponsors:read"),
  sponsors.listSponsors
);
app.post(
  "/api/sponsors",
  requirePermission("sponsors:write"),
  writeLimiter,
  validateBody(sponsorSchema),
  sponsors.addSponsor
);
app.put(
  "/api/sponsors/:id",
  requirePermission("sponsors:write"),
  vid,
  writeLimiter,
  validateBody(sponsorSchema),
  sponsors.updateSponsor
);
app.delete(
  "/api/sponsors/:id",
  requirePermission("sponsors:delete"),
  vid,
  writeLimiter,
  sponsors.deleteSponsor
);

app.get("/api/stats", requirePermission("stats:read"), stats.getStats);
app.put(
  "/api/stats",
  requirePermission("stats:write"),
  writeLimiter,
  validateBody(statsSchema),
  stats.updateStats
);

app.get(
  "/api/users",
  requirePermission("users:read"),
  auditedRead("read.users", "user_list", { dedupe: true }),
  users.listUsers
);
app.patch(
  "/api/users/:uid/role",
  requirePermission("users:role:write"),
  vuid,
  writeLimiter,
  users.updateRole
);
app.patch(
  "/api/users/:uid/status",
  requirePermission("users:role:write"),
  vuid,
  writeLimiter,
  users.updateStatus
);
app.put(
  "/api/users/:uid/grants",
  requirePermission("users:role:write"),
  vuid,
  writeLimiter,
  users.updateGrants
);

app.get(
  "/api/audit",
  requirePermission("audit:read"),
  auditedRead("read.audit_log", "audit_log", { dedupe: true }),
  audit.listAudit
);

const accessLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "unknown")}`,
  handler: limitExceeded("access"),
  message: {
    success: false,
    error: "Demasiados intentos, inténtalo más tarde",
  },
});

app.get(
  "/api/proposals",
  requirePermission("proposals:create"),
  proposals.listProposals
);
app.post(
  "/api/proposals",
  requirePermission("proposals:create"),
  writeLimiter,
  proposals.createProposal
);
app.put(
  "/api/proposals/:id",
  requirePermission("proposals:create"),
  vid,
  writeLimiter,
  proposals.updateProposal
);
app.post(
  "/api/proposals/:id/review",
  requirePermission("proposals:review"),
  vid,
  writeLimiter,
  proposals.reviewProposal
);
app.post(
  "/api/proposals/:id/publish",
  requirePermission("proposals:review"),
  vid,
  writeLimiter,
  proposals.publishProposal
);

app.get(
  "/api/events/:slug/staff",
  requirePermission("roster:read", { scopeParam: "slug" }),
  slugP,
  eventStaff.listStaff
);
app.put(
  "/api/events/:slug/staff/:uid",
  requirePermission("users:role:write"),
  slugP,
  vuid,
  writeLimiter,
  eventStaff.assignStaff
);
app.delete(
  "/api/events/:slug/staff/:uid",
  requirePermission("users:role:write"),
  slugP,
  vuid,
  writeLimiter,
  eventStaff.removeStaff
);

app.get("/api/me/events", requireAuth(), eventStaff.listMyEvents);

app.get("/api/access/requests/me", requireAuth(), access.getMyRequest);
app.post(
  "/api/access/requests",
  requireAuth(),
  accessLimiter,
  access.createRequest
);
app.post(
  "/api/access/invitations/redeem",
  requireAuth(),
  accessLimiter,
  access.redeemInvitation
);

app.get(
  "/api/access/requests",
  requirePermission("access:review"),
  access.listRequests
);
app.post(
  "/api/access/requests/:uid/decide",
  requirePermission("access:review"),
  vuid,
  writeLimiter,
  access.decideRequest
);
app.get(
  "/api/access/invitations",
  requirePermission("access:review"),
  access.listInvitations
);
app.post(
  "/api/access/invitations",
  requirePermission("access:review"),
  writeLimiter,
  access.createInvitation
);
app.delete(
  "/api/access/invitations/:id",
  requirePermission("access:review"),
  vid,
  writeLimiter,
  access.revokeInvitation
);

app.get("/api/forms", requirePermission("forms:read"), forms.listForms);
app.post(
  "/api/forms",
  requirePermission("forms:write"),
  writeLimiter,
  validateBody(formSchema),
  forms.addForm
);
app.put(
  "/api/forms/:id",
  requirePermission("forms:write"),
  vid,
  writeLimiter,
  validateBody(formUpdateSchema),
  forms.updateForm
);
app.delete(
  "/api/forms/:id",
  requirePermission("forms:write"),
  vid,
  writeLimiter,
  forms.deleteForm
);
app.get(
  "/api/forms/:id/responses",
  requirePermission("forms:responses:read"),
  vid,
  auditedRead("read.form_responses", "form", { targetIdParam: "id" }),
  forms.getFormResponses
);

app.get("/api/locations", requirePermission("locations:read"), locations.list);
app.post(
  "/api/locations",
  requirePermission("locations:write"),
  writeLimiter,
  validateBody(locationSchema),
  locations.create
);
app.put(
  "/api/locations/:id",
  requirePermission("locations:write"),
  vid,
  writeLimiter,
  validateBody(locationSchema),
  locations.update
);
app.delete(
  "/api/locations/:id",
  requirePermission("locations:delete"),
  vid,
  writeLimiter,
  locations.remove
);

app.get(
  "/api/minigame-templates",
  requirePermission("minigames:template:read"),
  minigameTemplates.list
);
app.post(
  "/api/minigame-templates",
  requirePermission("minigames:template:write"),
  writeLimiter,
  validateBody(minigameTemplateSchema),
  minigameTemplates.create
);
app.put(
  "/api/minigame-templates/:id",
  requirePermission("minigames:template:write"),
  vid,
  writeLimiter,
  validateBody(minigameTemplateSchema),
  minigameTemplates.update
);
app.delete(
  "/api/minigame-templates/:id",
  requirePermission("minigames:template:write"),
  vid,
  writeLimiter,
  minigameTemplates.remove
);

const minigamesOfEvent = () =>
  requirePermission("minigames:operate", { scopeParam: "slug" });
const manageMinigamesOfEvent = () =>
  requirePermission("minigames:manage", { scopeParam: "slug" });

app.get(
  "/api/events/:slug/minigames",
  minigamesOfEvent(),
  slugP,
  minigameInstances.list
);
app.post(
  "/api/events/:slug/minigames",
  manageMinigamesOfEvent(),
  slugP,
  writeLimiter,
  validateBody(minigameInstanceCreateSchema),
  minigameInstances.attach
);
app.patch(
  "/api/events/:slug/minigames/:id/state",
  minigamesOfEvent(),
  slugP,
  vid,
  minigameOperateLimiter,
  validateBody(minigameStateSchema),
  minigameInstances.setState
);
app.post(
  "/api/events/:slug/minigames/:id/quiz/advance",
  minigamesOfEvent(),
  slugP,
  vid,
  minigameOperateLimiter,
  minigameInstances.quizAdvance
);
app.post(
  "/api/events/:slug/minigames/:id/poll/advance",
  minigamesOfEvent(),
  slugP,
  vid,
  minigameOperateLimiter,
  minigameInstances.pollAdvance
);
app.post(
  "/api/events/:slug/minigames/:id/quiz/answer",
  requireParticipantAuth(),
  slugP,
  vid,
  quizAnswerLimiter,
  validateBody(minigameQuizAnswerSchema),
  minigameQuiz.answer
);
app.post(
  "/api/events/:slug/minigames/:id/poll/answer",
  requireParticipantAuth(),
  slugP,
  vid,
  quizAnswerLimiter,
  validateBody(minigameQuizAnswerSchema),
  minigamePoll.answer
);
app.delete(
  "/api/events/:slug/minigames/:id",
  manageMinigamesOfEvent(),
  slugP,
  vid,
  writeLimiter,
  minigameInstances.remove
);

app.post(
  "/api/events/:slug/minigames/session",
  slugP,
  joinLimiter,
  createGuestSession
);

app.post(
  "/api/events/:slug/minigames/join",
  requireParticipantAuth(),
  slugP,
  joinLimiter,
  validateBody(minigameJoinSchema),
  minigameJoin.join
);

app.post(
  "/api/events/:slug/credentials",
  verifyAppCheck("credenciales"),
  requireAuth(),
  slugP,
  credentialLimiter,
  validateBody(credentialCreateSchema),
  credentials.createCredential
);

app.patch(
  "/api/events/:slug/credentials/:id/image",
  verifyAppCheck("credenciales"),
  requireAuth(),
  slugP,
  vid,
  credentialLimiter,
  validateBody(credentialImageSchema),
  credentials.attachCredentialImage
);

app.patch(
  "/api/events/:slug/credentials/:id/bevy",
  requirePermission("credentials:operate", { scopeParam: "slug" }),
  slugP,
  vid,
  writeLimiter,
  validateBody(credentialBevyStatusSchema),
  credentials.setBevyStatus
);
app.patch(
  "/api/events/:slug/credentials/:id/photo",
  requirePermission("credentials:moderate", { scopeParam: "slug" }),
  slugP,
  vid,
  writeLimiter,
  validateBody(credentialPhotoModerationSchema),
  credentials.moderatePhoto
);
app.post(
  "/api/events/:slug/credentials/:id/email/retry",
  requirePermission("credentials:operate", { scopeParam: "slug" }),
  slugP,
  vid,
  writeLimiter,
  credentials.retryEmail
);
app.post(
  "/api/events/:slug/credentials/reminders",
  requirePermission("credentials:operate", { scopeParam: "slug" }),
  slugP,
  writeLimiter,
  validateBody(credentialReminderSchema),
  credentials.sendReminders
);
app.post(
  "/api/events/:slug/credentials/reconcile",
  requirePermission("credentials:operate", { scopeParam: "slug" }),
  slugP,
  writeLimiter,
  credentials.reconcileCredentials
);

const muralOfEvent = () =>
  requirePermission("mural:moderate", { scopeParam: "slug" });
const manageMuralOfEvent = () =>
  requirePermission("mural:manage", { scopeParam: "slug" });

app.post(
  "/api/events/:slug/mural/photos",
  verifyAppCheck("mural"),
  requireAuth(),
  slugP,
  muralUploadLimiter,
  validateBody(muralPhotoSchema),
  mural.uploadPhoto
);

app.post(
  "/api/events/:slug/mural/photos/:id/removal-request",
  requireAuth(),
  slugP,
  vid,
  muralRequestLimiter,
  validateBody(muralRemovalRequestSchema),
  mural.requestRemoval
);

app.patch(
  "/api/events/:slug/mural/photos/:id/review",
  muralOfEvent(),
  slugP,
  vid,
  muralReviewLimiter,
  validateBody(muralReviewSchema),
  mural.reviewPhoto
);
app.patch(
  "/api/events/:slug/mural/photos/:id/takedown",
  manageMuralOfEvent(),
  slugP,
  vid,
  muralReviewLimiter,
  validateBody(muralTakedownSchema),
  mural.takedownPhoto
);
app.patch(
  "/api/events/:slug/mural/settings",
  manageMuralOfEvent(),
  slugP,
  writeLimiter,
  validateBody(muralSettingsSchema),
  mural.setSettings
);
app.patch(
  "/api/events/:slug/mural/uploaders/:uid/block",
  manageMuralOfEvent(),
  slugP,
  vuid,
  writeLimiter,
  validateBody(muralUploaderBlockSchema),
  mural.blockUploader
);

app.get(
  "/api/settings/email",
  requirePermission("email:transport"),
  emailSettings.getEmailSettings
);
app.put(
  "/api/settings/email",
  requirePermission("email:transport"),
  writeLimiter,
  validateBody(emailTransportSchema),
  emailSettings.setEmailSettings
);

app.post(
  "/api/events/:slug/minigames/:id/roulette/spin",
  minigamesOfEvent(),
  slugP,
  vid,
  minigameOperateLimiter,
  minigameRoulette.spin
);

app.post(
  "/api/events/:slug/minigames/:id/bingo/draw",
  minigamesOfEvent(),
  slugP,
  vid,
  ballLimiter,
  minigameBingo.drawBall
);
app.post(
  "/api/events/:slug/minigames/:id/bingo/claim",
  requireAuth(),
  slugP,
  vid,
  claimLimiter,
  minigameBingo.claim
);

const vwid = validateParamId("wordId");
app.get(
  "/api/events/:slug/minigames/:id/words",
  minigamesOfEvent(),
  slugP,
  vid,
  minigameWords.listWords
);
app.patch(
  "/api/events/:slug/minigames/:id/words/:wordId/hidden",
  minigamesOfEvent(),
  slugP,
  vid,
  vwid,
  writeLimiter,
  validateBody(minigameWordHiddenSchema),
  minigameWords.setWordHidden
);
app.get(
  "/api/events/:slug/minigames/:id/winners",
  minigamesOfEvent(),
  slugP,
  vid,
  minigameWords.listWinners
);

const certificatesOfEvent = () =>
  requirePermission("certificates:send", { scopeParam: "slug" });
app.get(
  "/api/events/:slug/certificates",
  certificatesOfEvent(),
  slugP,
  auditedRead("read.certificates", "event", {
    dedupe: true,
    targetIdParam: "slug",
  }),
  eventCertificates.getEventCertificates
);
app.get(
  "/api/events/:slug/certificates/settings",
  certificatesOfEvent(),
  slugP,
  eventCertificates.getCertificateSettings
);
app.put(
  "/api/events/:slug/certificates/settings",
  certificatesOfEvent(),
  slugP,
  writeLimiter,
  validateBody(certificateSettingsSchema),
  eventCertificates.saveCertificateSettings
);
app.post(
  "/api/events/:slug/certificates/people",
  certificatesOfEvent(),
  slugP,
  writeLimiter,
  validateBody(certificatePeopleCreateSchema),
  eventCertificates.addCertificatePeople
);
app.post(
  "/api/events/:slug/certificates/send",
  certificatesOfEvent(),
  slugP,
  writeLimiter,
  validateBody(certificateEnqueueSchema),
  eventCertificates.enqueueCertificates
);
app.post(
  "/api/events/:slug/certificates/cancel",
  certificatesOfEvent(),
  slugP,
  writeLimiter,
  validateBody(certificateCancelSchema),
  eventCertificates.cancelCertificates
);
app.patch(
  "/api/events/:slug/certificates/:id",
  certificatesOfEvent(),
  slugP,
  vid,
  writeLimiter,
  validateBody(certificatePersonUpdateSchema),
  eventCertificates.updateCertificatePerson
);
app.delete(
  "/api/events/:slug/certificates/:id",
  certificatesOfEvent(),
  slugP,
  vid,
  writeLimiter,
  eventCertificates.removeCertificatePerson
);
app.post(
  "/api/certificates/preview",
  requirePermission("certificates:send"),
  writeLimiter,
  validateBody(certificatePreviewSchema),
  eventCertificates.previewCertificate
);
app.get(
  "/api/certificates/manual",
  requirePermission("certificates:send"),
  auditedRead("read.certificates", "certificate_manual", { dedupe: true }),
  eventCertificates.listManualCertificates
);
app.post(
  "/api/certificates/manual",
  requirePermission("certificates:send"),
  writeLimiter,
  validateBody(certificateManualSchema),
  eventCertificates.createManualCertificates
);

app.post(
  "/api/events/:slug/checkin/import",
  requirePermission("checkin:import", { scopeParam: "slug" }),
  slugP,
  writeLimiter,
  validateBody(checkinImportSchema),
  checkin.importRoster
);
app.post(
  "/api/events/:slug/checkin/manual",
  requirePermission("checkin:operate", { scopeParam: "slug" }),
  slugP,
  writeLimiter,
  validateBody(checkinManualAttendeeSchema),
  checkin.registerManualAttendee
);

app.post(
  "/api/rebuild",
  requirePermission("rebuild:trigger"),
  writeLimiter,
  triggerRebuild
);

app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    logger.error("Unhandled error", {
      requestId: req.auditContext?.requestId,
      method: req.method,
      path: req.path,
      err,
    });
    if (res.headersSent) return;
    res.status(500).json({ success: false, error: safeError(err) });
  }
);

const parsedMinInstances = Number.parseInt(
  process.env.API_MIN_INSTANCES ?? "0",
  10
);
const apiMinInstances =
  Number.isFinite(parsedMinInstances) && parsedMinInstances > 0
    ? Math.min(parsedMinInstances, 10)
    : 0;

export const api = onRequest(
  {
    secrets: [GITHUB_TOKEN, GMAIL_USER, GMAIL_APP_PASSWORD],
    invoker: "public",
    timeoutSeconds: 300,
    memory: "1GiB",
    cpu: 2,
    concurrency: 150,
    minInstances: apiMinInstances,
    maxInstances: 10,
  },
  app
);

export {
  onMinigameResponseWritten,
  onMinigameParticipantCreated,
} from "./triggers/recomputeAggregates";
export { finishQuizQuestion } from "./handlers/minigameQuiz";
export { onRosterCheckinWritten } from "./triggers/auditCheckin";
export { drainCredentialEmails } from "./triggers/drainCredentialEmails";
export { purgeCredentialImages } from "./triggers/purgeCredentialImages";
export { purgeRegistrationData } from "./triggers/purgeRegistrationData";
export {
  drainCertificateEmails,
  scheduleCertificateDrain,
} from "./triggers/drainCertificateEmails";
export { auditAlerts } from "./triggers/auditAlerts";
export { exportAudit } from "./triggers/exportAudit";
