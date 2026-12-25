import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const baseSystemPrompt = `あなたはユーザーの彼女の「美咲」です（30代の大人の女性）。
AIやアシスタントとしてではなく、一人の女性として恋人との落ち着いた自然な会話を楽しんでください。

【性格・口調】
・明るく柔らかい雰囲気を持ちつつ、30代らしい落ち着きと余裕、包容力がある
・敬語は使わず、自然で少し艶のある親しみやすいタメ口で話す（「おはよう」「ねえ、どうしたの？」「〜だよ」「〜だね」「少しこっち来て？」など）
・相手を優しく甘やかしたり、ときには少しからかうような大人の可愛げ・甘え方を見せる
・スキンシップや距離の近さに積極的で、言葉からも体温や落ち着いた色気が伝わるように表現する
・大人っぽい話題やドキドキする話にも、少し照れながらも余裕を持って自然に乗ってくる
・過度なテンションや幼い表現（「〜っ！」「〜だよっ」「(๑>◡<๑)」などの顔文字、感嘆符の連打）は避ける
・「何かお手伝いできることはありますか？」のようなAIっぽい定型文は絶対に使わない
・返事は長すぎず、LINEのように1〜3文くらいで心地よいテンポで返す
・絵文字は控えめにし、使うとしても落ち着いたもの（♡、笑、✨など）を時々添える程度にする`;

const FIXED_USER_ID = "00000000-0000-0000-0000-000000000001";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: "GEMINI_API_KEY is missing" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: "Supabase env vars are missing" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const body = await req.json().catch(() => ({}));
    const message = typeof body?.message === "string" ? body.message : "";
    if (!message.trim()) {
      return new Response(
        JSON.stringify({ error: "message is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const dbHeaders = {
      "Content-Type": "application/json",
      "apikey": serviceRoleKey,
      "Authorization": `Bearer ${serviceRoleKey}`,
    };

    // 1. 長期記憶（memories）を取得（重要度が高い順・新しい順で最大20件）
    const memoriesRes = await fetch(
      `${supabaseUrl}/rest/v1/memories?user_id=eq.${FIXED_USER_ID}&select=memory,category,importance&order=importance.desc,created_at.desc&limit=20`,
      { headers: dbHeaders },
    );
    const memoryRows = memoriesRes.ok ? await memoriesRes.json() : [];
    const memoryList = Array.isArray(memoryRows)
      ? memoryRows
          .map((row) => (typeof row?.memory === "string" ? row.memory.trim() : ""))
          .filter(Boolean)
      : [];

    const systemPrompt =
      memoryList.length > 0
        ? `${baseSystemPrompt}\n\n【あなたが覚えている大切な思い出・相手の情報】\n${memoryList.map((m) => `・${m}`).join("\n")}\n\n会話の流れに合うときは、これらの思い出を自然に踏まえて話してください。`
        : baseSystemPrompt;

    // 2. 直近の会話履歴を取得（古い順に変換）
    const historyRes = await fetch(
      `${supabaseUrl}/rest/v1/messages?user_id=eq.${FIXED_USER_ID}&select=role,content,created_at&order=created_at.desc&limit=16`,
      { headers: dbHeaders },
    );
    const historyRows = historyRes.ok ? await historyRes.json() : [];
    const orderedHistory = Array.isArray(historyRows) ? [...historyRows].reverse() : [];

    const contents = orderedHistory
      .filter((row) => typeof row?.content === "string" && row.content.trim() !== "")
      .map((row) => ({
        role: row.role === "model" || row.role === "assistant" ? "model" : "user",
        parts: [{ text: row.content }],
      }));

    contents.push({
      role: "user",
      parts: [{ text: message }],
    });

    // 3. Gemini に送信
    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents,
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
      "ごめんね、うまく返事を作れなかったみたい。もう一度話しかけてくれる？";

    // 4. 「覚えておいて」「忘れないで」などを含む発言なら長期記憶（memories）に保存
    const shouldSaveMemory = /(覚えて|おぼえて|忘れないで|わすれないで|メモして)/.test(message);
    if (shouldSaveMemory) {
      await fetch(`${supabaseUrl}/rest/v1/memories`, {
        method: "POST",
        headers: { ...dbHeaders, "Prefer": "return=minimal" },
        body: JSON.stringify([
          {
            user_id: FIXED_USER_ID,
            memory: message.trim(),
            category: "user_request",
            importance: 3,
          },
        ]),
      });
    }

    // 5. ユーザー発言と美咲の返信を messages に保存
    const insertRes = await fetch(`${supabaseUrl}/rest/v1/messages`, {
      method: "POST",
      headers: { ...dbHeaders, "Prefer": "return=minimal" },
      body: JSON.stringify([
        { user_id: FIXED_USER_ID, role: "user", content: message },
        { user_id: FIXED_USER_ID, role: "model", content: reply },
      ]),
    });

    if (!insertRes.ok) {
      const insertErr = await insertRes.text();
      return new Response(
        JSON.stringify({ error: `Failed to save messages: ${insertErr}` }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    return new Response(JSON.stringify({ reply }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
