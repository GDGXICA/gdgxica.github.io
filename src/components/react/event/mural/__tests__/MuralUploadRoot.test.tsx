import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  uploadMuralPhoto: vi.fn(),
  requestMuralRemoval: vi.fn(),
  prepareMuralPhoto: vi.fn(),
  mine: [] as unknown[],
}));

vi.mock("@/lib/api", () => ({
  api: {
    uploadMuralPhoto: mocks.uploadMuralPhoto,
    requestMuralRemoval: mocks.requestMuralRemoval,
  },
}));

vi.mock("@/lib/firebase", () => ({
  signInAnonymouslyIfNeeded: async () => ({ uid: "anon-1" }),
}));

vi.mock("../useMuralSettings", () => ({
  useMuralSettings: () => ({
    settings: {
      state: "open",
      maxPerUid: 10,
      maxTotal: 1500,
      acceptedTotal: 0,
      headline: "Sube tus fotos",
    },
    loading: false,
  }),
}));

vi.mock("../useMyMuralPhotos", () => ({
  useMyMuralPhotos: () => ({ mine: mocks.mine, loading: false }),
}));

vi.mock("../prepareMuralPhoto", () => ({
  prepareMuralPhoto: mocks.prepareMuralPhoto,
  clientRequestIdFor: (file: File) => `id-${file.name}`,
}));

import { MuralUploadRoot } from "../MuralUploadRoot";

function jpeg(name: string): File {
  return new File([new Uint8Array(8)], name, { type: "image/jpeg" });
}

function fileInput(): HTMLInputElement {
  return document.querySelector('input[type="file"]') as HTMLInputElement;
}

async function ready() {
  await waitFor(() => expect(fileInput()).toBeInTheDocument());
  await userEvent.click(screen.getByRole("checkbox"));
}

beforeEach(() => {
  mocks.uploadMuralPhoto.mockReset();
  mocks.requestMuralRemoval.mockReset();
  mocks.prepareMuralPhoto.mockReset();
  mocks.mine = [];
  mocks.prepareMuralPhoto.mockResolvedValue({
    dataUrl: "data:image/jpeg;base64,AAAA",
    width: 1600,
    height: 1200,
  });
});

afterEach(cleanup);

describe("MuralUploadRoot", () => {
  it("sube los archivos elegidos, de uno en uno", async () => {
    mocks.uploadMuralPhoto.mockResolvedValue({
      success: true,
      data: { id: "x" },
    });
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.upload(fileInput(), [jpeg("a.jpg"), jpeg("b.jpg")]);

    await waitFor(() =>
      expect(mocks.uploadMuralPhoto).toHaveBeenCalledTimes(2)
    );
  });

  /**
   * rate_ip es el ÚNICO tope que se pasa solo. Antes caía al error genérico y
   * el bucle seguía con el resto de archivos, machacando una red que ya estaba
   * diciendo que esperase.
   */
  it("un 429 DETIENE el lote en vez de seguir con los demás", async () => {
    mocks.uploadMuralPhoto.mockResolvedValue({
      success: false,
      code: "rate_ip",
      error: "demasiadas",
    });
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.upload(fileInput(), [
      jpeg("a.jpg"),
      jpeg("b.jpg"),
      jpeg("c.jpg"),
    ]);

    await waitFor(() =>
      expect(screen.getByText(/espera unos segundos/i)).toBeInTheDocument()
    );
    expect(mocks.uploadMuralPhoto).toHaveBeenCalledTimes(1);
  });

  it("tras un 429 se puede volver a intentar", async () => {
    mocks.uploadMuralPhoto.mockResolvedValue({
      success: false,
      code: "rate_ip",
      error: "demasiadas",
    });
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.upload(fileInput(), [jpeg("a.jpg")]);

    await waitFor(() => expect(fileInput()).not.toBeDisabled());
  });

  /**
   * canvas.toDataURL revienta en Safari iOS con imágenes grandes. Sin
   * try/catch la fase se quedaba en "working" para siempre y el formulario
   * moría hasta recargar la página.
   */
  it("si preparar la foto lanza, el formulario sigue utilizable", async () => {
    mocks.prepareMuralPhoto.mockRejectedValue(new Error("toDataURL"));
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.upload(fileInput(), [jpeg("a.jpg")]);

    await waitFor(() =>
      expect(
        screen.getByText(/no pudimos preparar la foto/i)
      ).toBeInTheDocument()
    );
    expect(fileInput()).not.toBeDisabled();
  });

  it("al agotar la cuota deja de ofrecer el selector", async () => {
    mocks.uploadMuralPhoto.mockResolvedValue({
      success: false,
      code: "quota_uid",
      error: "Ya subiste tus 10 fotos.",
    });
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.upload(fileInput(), [jpeg("a.jpg")]);

    await waitFor(() =>
      expect(screen.getByText(/ya subiste tus 10 fotos/i)).toBeInTheDocument()
    );
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it("manda un id derivado del archivo, no uno aleatorio", async () => {
    mocks.uploadMuralPhoto.mockResolvedValue({
      success: true,
      data: { id: "x" },
    });
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.upload(fileInput(), [jpeg("vacaciones.jpg")]);

    await waitFor(() => expect(mocks.uploadMuralPhoto).toHaveBeenCalled());
    expect(mocks.uploadMuralPhoto).toHaveBeenCalledWith(
      "devfest",
      expect.objectContaining({ clientRequestId: "id-vacaciones.jpg" })
    );
  });

  it("no ofrece subir sin marcar el consentimiento", async () => {
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await waitFor(() => expect(fileInput()).toBeInTheDocument());
    expect(fileInput()).toBeDisabled();
  });

  it("no fuerza la cámara: se puede elegir del carrete", async () => {
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await waitFor(() => expect(fileInput()).toBeInTheDocument());
    expect(fileInput()).not.toHaveAttribute("capture");
  });

  it("ofrece un botón visible que abre el selector de fotos", async () => {
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();
    const click = vi.spyOn(fileInput(), "click");

    await userEvent.click(
      screen.getByRole("button", { name: /elegir fotos/i })
    );

    expect(click).toHaveBeenCalledTimes(1);
  });

  it("sin consentimiento, el botón está desactivado y dice por qué", async () => {
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await waitFor(() => expect(fileInput()).toBeInTheDocument());

    expect(
      screen.getByRole("button", { name: /elegir fotos/i })
    ).toBeDisabled();
    expect(screen.getByText(/marca la casilla/i)).toBeInTheDocument();
  });

  it("el selector de archivos oculto no recibe el foco ni se anuncia", async () => {
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();
    expect(fileInput()).toHaveAttribute("tabindex", "-1");
    expect(fileInput()).toHaveAttribute("aria-hidden", "true");
  });

  it("explica la revisión de fotos desde el primer momento", () => {
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    expect(
      screen.getByText(/revisa cada foto antes de que se vea/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("heading")).toHaveTextContent("Sube tus fotos");
  });

  it("con fotos ya subidas, invita a subir más", async () => {
    mocks.mine = [
      {
        id: "p1",
        status: "pending",
        downloadUrl: null,
        alias: "",
        createdAt: null,
      },
    ];
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    expect(
      screen.getByRole("button", { name: /subir más fotos/i })
    ).toBeEnabled();
  });

  it("usa un modal accesible (sin window.prompt) para solicitar retirada", async () => {
    const promptSpy = vi.spyOn(window, "prompt");
    mocks.requestMuralRemoval.mockResolvedValue({ success: true });
    mocks.mine = [
      {
        id: "p1",
        status: "approved",
        downloadUrl: "https://example.com/p1.jpg",
        alias: "Ana",
        createdAt: null,
      },
    ];
    render(<MuralUploadRoot slug="devfest" headline="Fotos" />);
    await ready();

    await userEvent.click(
      screen.getByRole("button", { name: /pedir que la quiten/i })
    );
    expect(promptSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.type(
      screen.getByPlaceholderText(/prefiero que no salga/i),
      "Foto movida"
    );
    await userEvent.click(
      screen.getByRole("button", { name: /solicitar retirada/i })
    );

    await waitFor(() =>
      expect(mocks.requestMuralRemoval).toHaveBeenCalledWith(
        "devfest",
        "p1",
        "Foto movida"
      )
    );
  });
});

describe("MuralUploadRoot al terminar el evento", () => {
  const END = "2026-11-28T13:30:00-05:00";
  const OVER = /el evento ya terminó/i;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("no ofrece subir aunque el mural siga abierto en los ajustes", async () => {
    render(
      <MuralUploadRoot
        slug="devfest"
        headline="Fotos"
        endsAt="2020-01-01T00:00:00-05:00"
      />
    );

    expect(await screen.findByText(OVER)).toBeInTheDocument();
    expect(fileInput()).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("se cierra solo, sin recargar, al llegar la hora de fin", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(END) - 5_000);
    render(<MuralUploadRoot slug="devfest" headline="Fotos" endsAt={END} />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fileInput()).toBeInTheDocument();
    expect(screen.queryByText(OVER)).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(5_000));

    expect(screen.getByText(OVER)).toBeInTheDocument();
    expect(fileInput()).toBeNull();
  });

  // El límite de setTimeout es de unos 24,8 días; pasado de ahí dispara ya.
  it("no se cierra antes de tiempo cuando falta más de un mes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse(END) - 60 * 24 * 60 * 60 * 1000);
    render(<MuralUploadRoot slug="devfest" headline="Fotos" endsAt={END} />);

    await act(() => vi.advanceTimersByTimeAsync(30 * 24 * 60 * 60 * 1000));

    expect(fileInput()).toBeInTheDocument();
    expect(screen.queryByText(OVER)).toBeNull();
  });
});
