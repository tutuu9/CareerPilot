// Shows the chats that have written to your bot, so that TELEGRAM_CHAT_ID can be filled in.
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error('Put TELEGRAM_BOT_TOKEN into .env first.');
  process.exit(1);
}
const answer = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, { signal: AbortSignal.timeout(15_000) }).then((response) => response.json(), () => null);
if (!answer?.ok) {
  console.error(answer ? 'Telegram refused the token. Copy it from @BotFather again.' : 'Telegram did not answer. Check the connection.');
  process.exit(1);
}
const chats = new Map(answer.result.flatMap((update) => (update.message?.chat ? [[update.message.chat.id, update.message.chat]] : [])));
if (chats.size === 0) console.log('No messages yet. Open your bot in Telegram, press Start and run this again.');
for (const [id, chat] of chats) console.log(`TELEGRAM_CHAT_ID=${id}   (${chat.title ?? chat.first_name ?? 'chat'})`);
