import { describe, expect, it } from "vitest";
import {
  PRIVACY_POLICY_DATE_LABEL,
  PRIVACY_POLICY_VERSION,
} from "@/lib/consent";
import { KNOWN_POLICY_VERSIONS } from "../../../functions/src/schemas/credentials";

describe("versión de la política de privacidad", () => {
  // The credential form sends this version, and the API rejects any it does
  // not list: a bump on one side only would break every registration.
  it("la API acepta la versión que muestra el sitio", () => {
    expect(KNOWN_POLICY_VERSIONS).toContain(PRIVACY_POLICY_VERSION);
  });

  // Consents already stored name this one; its text must stay recognised.
  it("la API sigue aceptando la versión anterior", () => {
    expect(KNOWN_POLICY_VERSIONS).toContain("2026-08-01");
  });

  it("la fecha visible corresponde a la versión", () => {
    const label = new Intl.DateTimeFormat("es-PE", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${PRIVACY_POLICY_VERSION}T00:00:00Z`));

    expect(PRIVACY_POLICY_DATE_LABEL).toBe(label);
  });
});
