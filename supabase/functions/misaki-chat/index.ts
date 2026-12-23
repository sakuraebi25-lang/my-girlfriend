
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

return new Response(JSON.stringify({ 
