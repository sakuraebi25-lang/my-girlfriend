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

const allowedExpressions = [
  "calm",
  "happy",
  "angry",
  "shy",
  "surprised",
  "worried",
  "tease",
  "sleepy",
  "thinking",
];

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

    // 3. Gemini で美咲の返事を作成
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

    // 4. 会話から自動で重要な情報を抽出して memories に保存
    try {
      const existingText =
        memoryList.length > 0 ? memoryList.join("\n") : "（まだなし）";

      const extractPrompt = `以下のユーザーの発言から、今後も長く覚えておくべき重要な情報（名前・誕生日・好み・食べ物・苦手なもの・仕事・生活習慣・約束・記念日・大切な出来事など）があれば抽出してください。

【すでに覚えていること】
${existingText}

【今回のユーザーの発言】
${message}

【ルール】
・挨拶や相槌、一時的な雑談（「おはよう」「眠い」「さっき何て言った？」など）は無視して save を false にする
・すでに覚えている内容と重複している場合も save を false にする
・覚えるべきことがある場合のみ save を true にし、短い一文の memory にまとめる（例：「オムライスが好き」「誕生日は5月12日」）
・category は profile / preference / event / promise / general のいずれか
・importance は 1〜5 の整数（誕生日・約束・名前などは4〜5、好みの食べ物などは3）
・必ず次のJSON形式だけで返す：
{"save": false, "memory": "", "category": "general", "importance": 1}`;

      const extractRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: extractPrompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.1,
            },
          }),
        },
      );

      if (extractRes.ok) {
        const extractData = await extractRes.json();
        const rawText = extractData?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        const parsed = JSON.parse(rawText);

        if (parsed?.save === true && typeof parsed?.memory === "string" && parsed.memory.trim()) {
          const importanceNum = Number(parsed?.importance);
          const safeImportance =
            Number.isFinite(importanceNum)
              ? Math.min(5, Math.max(1, Math.round(importanceNum)))
              : 3;

          await fetch(`${supabaseUrl}/rest/v1/memories`, {
            method: "POST",
            headers: { ...dbHeaders, "Prefer": "return=minimal" },
            body: JSON.stringify([
              {
                user_id: FIXED_USER_ID,
                memory: parsed.memory.trim(),
                category: typeof parsed?.category === "string" && parsed.category.trim()
                  ? parsed.category.trim()
                  : "general",
                importance: safeImportance,
              },
            ]),
          });
        }
      }
    } catch (_extractErr) {
      // 自動抽出に失敗しても、チャットの返信自体は止めない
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

    // 6. 会話と返信に合う表情キーを1つ判定
    let expression = "calm";
    try {
      const exprPrompt = `次の会話と美咲の返事に最も合う表情キーを1つだけ選んでください。
選択肢: ${allowedExpressions.join(", ")}

ユーザー: ${message}
美咲: ${reply}

JSONのみ: {"expression":"calm"}`;

      const exprRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: exprPrompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.2,
            },
          }),
        },
      );

      if (exprRes.ok) {
        const exprData = await exprRes.json();
        const rawExpr = exprData?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        const parsedExpr = JSON.parse(rawExpr);
        if (
          typeof parsedExpr?.expression === "string" &&
          allowedExpressions.includes(parsedExpr.expression)
        ) {
          expression = parsedExpr.expression;
        }
      }
    } catch (_exprErr) {
      // 判定に失敗しても返信は止めない
    }

    return new Response(JSON.stringify({ reply, expression }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
