import OpenAI from "openai";

export async function GET() {
  return Response.json({ ok: true, route: "/api/transcribe" });
}

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const file = form.get("file");

    if (!file || !(file instanceof File)) {
      return Response.json(
        { error: "Missing file. Send multipart/form-data with key 'file'." },
        { status: 400 }
      );
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return Response.json(
        { error: "OPENAI_API_KEY is not set in .env.local" },
        { status: 500 }
      );
    }

    const openai = new OpenAI({ apiKey });

    // Use the transcription model you confirmed worked
    const transcript = await openai.audio.transcriptions.create({
      file,
      model: "gpt-4o-mini-transcribe",
    });

    const text = (transcript as any)?.text ?? "";
    return Response.json({ transcript: text });
  } catch (err: any) {
    return Response.json(
      { error: err?.message ?? "Unknown error in /api/transcribe" },
      { status: 500 }
    );
  }
}
