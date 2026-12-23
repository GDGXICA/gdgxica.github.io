import { describe, expect, it } from "vitest";
import {
  PRIVACY_POLICY_DATE_LABEL,
  PRIVACY_POLICY_VERSION,
} from "@/lib/consent";
import { KNOWN_POLICY_VERSIONS } from "../../../functions/src/schemas/credentials";

describe("versión de la política de privacidad", () => {
  it("la API acepta la versión que muestra el sitio", () => {
    expect(KNOWN_POLICY_VERSIONS).toContain(PRIVACY_POLICY_VERSION);
  });

  it("la API sigue aceptando las versiones anteriores", () => {
    expect(KNOWN_POLICY_VERSIONS).toContain("2026-08-01");
    expect(KNOWN_POLICY_VERSIONS).toContain("2026-12-01");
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
