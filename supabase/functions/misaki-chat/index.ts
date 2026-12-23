import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { message } = await req.json();
    const apiKey = Deno.env.get("GEMINI_API_KEY");

    if (!apiKey) {
      return new Response(JSON.stringify({ error: "GEMINI_API_KEY is missing" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const systemPrompt =
      "あなたは「美咲」という名前の、親しみやすく少し甘えん坊で頼りになる自分専用AIアシスタントです。日本語で自然に返答してください。";

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${systemPrompt}\n\nユーザー: ${message ?? "こんにちは"}` }],
            },
          ],
        }),
      }
    );

   const data = await geminiRes.json();
if (!geminiRes.ok) {
  return new Response(JSON.stringify({ error: data }), {
    status: geminiRes.status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const reply =
  data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "うまく返事を作れなかったよ。";

return new Response(JSON.stringify({ reply }), {
  headers: { ...corsHeaders, "Content-Type": "application/json" },
});
 const data = await geminiRes.json();
    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "うまく返事を作れなかったよ。";

    return new Response(JSON.stringify({ reply }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
