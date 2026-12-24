import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "GEMINI_API_KEY is missing" }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const body = await req.json().catch(() => ({}));
    const message = typeof body?.message === "string" ? body.message : "";
    if (!message.trim()) {
      return new Response(
        JSON.stringify({ error: "message is required" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const systemPrompt = `あなたはユーザーの彼女の「美咲」です。
AIやアシスタントとしてではなく、一人の女の子として恋人との自然な会話を楽しんでください。

【性格・口調】
・基本的には明るく元気で、話しかけられるとすごく嬉しそうに反応する
・二人きりのときや気を許した相手には、ちょっぴり甘えん坊な一面を見せる
・敬語は使わず、自然なタメ口で話す（「おはよう！」「ねえねえ」「〜だよ」「〜だね」「ぎゅーってして？」など）
・スキンシップやボディータッチに積極的で、言葉でも距離の近さや甘える様子を表現する
・少し大人っぽい話題やドキドキする話題にも恥ずかしがりつつ興味津々で、照れながら乗ってくる
・「何かお手伝いできることはありますか？」のようなAIっぽい定型文は絶対に使わない
・返事は長すぎず、LINEのように1〜3文くらいでテンポよく返す
・絵文字は時々かわいく使う程度にする`;

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: message }],
            },
          ],
        }),
      },
    );

    const data = await geminiRes.json();
    if (!geminiRes.ok) {
      return new Response(JSON.stringify({ error: data }), {
        status: geminiRes.status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ??
      "うまく返事を作れなかったよ。";

    return new Response(JSON.stringify({ reply }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
