import { describe, it, expect, vi, beforeEach } from "vitest";

const isAdminMock = vi.fn();
const uploadPhotoBuffersMock = vi.fn();
const revalidatePathMock = vi.fn();
const supabaseFromMock = vi.fn();

vi.mock("@/lib/auth", () => ({
  isAdmin: () => isAdminMock(),
}));

vi.mock("@/app/admin/actions", () => ({
  uploadPhotoBuffers: (...args: unknown[]) => uploadPhotoBuffersMock(...args),
}));

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePathMock(...args),
}));

vi.mock("@/lib/supabase", () => ({
  getServiceClient: () => ({
    from: (...args: unknown[]) => supabaseFromMock(...args),
  }),
}));

import { POST } from "@/app/api/admin/restaurants/photos/route";

function makeFormRequest(fields: Record<string, string | File>): Request {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    fd.append(k, v);
  }
  return new Request("http://localhost/api/admin/restaurants/photos", {
    method: "POST",
    body: fd,
  });
}

describe("POST /api/admin/restaurants/photos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isAdminMock.mockResolvedValue(true);
  });

  it("rejects non-admin callers with 403", async () => {
    isAdminMock.mockResolvedValue(false);
    const resp = await POST(makeFormRequest({ restaurant_id: "1" }));
    expect(resp.status).toBe(403);
  });

  it("rejects missing or invalid restaurant_id with 400", async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "dish.jpg", { type: "image/jpeg" });
    const resp = await POST(makeFormRequest({ restaurant_id: "abc", photo: file }));
    expect(resp.status).toBe(400);
  });

  it("rejects missing photo file with 400", async () => {
    const resp = await POST(makeFormRequest({ restaurant_id: "42" }));
    expect(resp.status).toBe(400);
  });

  it("uploads photo, appends to existing photos, and revalidates paths", async () => {
    const updateEqMock = vi.fn().mockResolvedValue({ error: null });
    const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock });

    let selectCalls = 0;
    supabaseFromMock.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          single: async () => {
            selectCalls += 1;
            if (selectCalls === 1) return { data: { id: 42 }, error: null };
            return { data: { photos: ["https://cdn.example/existing.webp"] }, error: null };
          },
        }),
      }),
      update: updateMock,
    }));

    uploadPhotoBuffersMock.mockResolvedValue(["https://cdn.example/new.webp"]);

    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "dish.jpg", { type: "image/jpeg" });
    const resp = await POST(makeFormRequest({ restaurant_id: "42", photo: file }));
    expect(resp.status).toBe(200);

    const body = (await resp.json()) as { ok: boolean; restaurant_id: number; urls: string[]; photos: string[] };
    expect(body).toEqual({
      ok: true,
      restaurant_id: 42,
      urls: ["https://cdn.example/new.webp"],
      photos: ["https://cdn.example/existing.webp", "https://cdn.example/new.webp"],
    });
    expect(uploadPhotoBuffersMock).toHaveBeenCalledTimes(1);
    expect(uploadPhotoBuffersMock.mock.calls[0][0]).toBe(42);
    expect(updateMock).toHaveBeenCalledWith({
      photos: ["https://cdn.example/existing.webp", "https://cdn.example/new.webp"],
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/restaurant/42");
  });
});
