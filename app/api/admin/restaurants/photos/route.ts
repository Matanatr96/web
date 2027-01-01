import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/auth";
import { getServiceClient } from "@/lib/supabase";
import { uploadPhotoBuffers } from "@/app/admin/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Admin-gated per-photo upload endpoint (`multipart/form-data`).
 *
 * Uploading compressed photos one request at a time after saving the restaurant
 * keeps every request well below Vercel's hard 4.5 MB serverless payload limit
 * (even when attaching multiple phone photos) and eliminates the 33% base64
 * overhead of JSON photo payloads.
 *
 * Expected `multipart/form-data` fields:
 * - `restaurant_id`: numeric restaurant primary key.
 * - `photo` (or `photos`): one or more image `File` objects.
 */
export async function POST(req: Request) {
  try {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const fd = await req.formData();
    const rawId = fd.get("restaurant_id");
    const restaurantId = typeof rawId === "string" ? Number(rawId.trim()) : NaN;
    if (!Number.isInteger(restaurantId) || restaurantId <= 0) {
      return NextResponse.json({ error: "Valid restaurant_id is required." }, { status: 400 });
    }

    const fileEntries = [...fd.getAll("photo"), ...fd.getAll("photos")].filter(
      (entry): entry is File => entry instanceof File && entry.size > 0,
    );
    if (fileEntries.length === 0) {
      return NextResponse.json({ error: "At least one non-empty photo file is required." }, { status: 400 });
    }

    const supabase = getServiceClient();
    const { data: existingRow, error: lookupErr } = await supabase
      .from("restaurants")
      .select("id")
      .eq("id", restaurantId)
      .single();
    if (lookupErr || !existingRow) {
      return NextResponse.json({ error: "Restaurant not found." }, { status: 404 });
    }

    const buffers: Buffer[] = [];
    for (const file of fileEntries) {
      buffers.push(Buffer.from(await file.arrayBuffer()));
    }
    const uploadedUrls = await uploadPhotoBuffers(restaurantId, buffers);

    const { data: currentRow, error: readErr } = await supabase
      .from("restaurants")
      .select("photos")
      .eq("id", restaurantId)
      .single();
    if (readErr) {
      return NextResponse.json({ error: `Failed to read photos: ${readErr.message}` }, { status: 500 });
    }

    const mergedPhotos = [...(currentRow?.photos ?? []), ...uploadedUrls];
    const { error: updateErr } = await supabase
      .from("restaurants")
      .update({ photos: mergedPhotos })
      .eq("id", restaurantId);
    if (updateErr) {
      return NextResponse.json({ error: `Failed to save photo URLs: ${updateErr.message}` }, { status: 500 });
    }

    revalidatePath("/");
    revalidatePath("/restaurants");
    revalidatePath("/restaurants/table");
    revalidatePath("/restaurants/suggestions");
    revalidatePath("/map");
    revalidatePath("/admin");
    revalidatePath("/admin/restaurants");
    revalidatePath(`/restaurant/${restaurantId}`);

    return NextResponse.json({
      ok: true,
      restaurant_id: restaurantId,
      urls: uploadedUrls,
      photos: mergedPhotos,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("api/admin/restaurants/photos error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
