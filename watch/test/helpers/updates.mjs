// Telegram update fixtures (test/fixtures/telegram), with $ADDRESS and the text replaced as a test needs.

import { readFileSync } from 'node:fs';

const DIR = new URL('../fixtures/telegram/', import.meta.url);
export const BOT_USERNAME = 'qanary_watch_test_bot';

/** The fixture `name`, with $ADDRESS replaced by `address`, and the message text replaced when `text` is given. */
export function update(name, { address = '', text } = {}) {
  const u = JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8').split('$ADDRESS').join(address));
  if (text !== undefined && u.message) u.message.text = text;
  return u;
}

let next = 1;
/** A message update in a private chat (or `chat`) with `text`. */
export function message(text, { chatId = 4242, chatType = 'private', fromId = chatId > 0 ? chatId : 4343, senderChat, topicId } = {}) {
  return {
    update_id: 910000000 + next,
    message: {
      message_id: next++,
      from: { id: fromId, is_bot: false, first_name: 'Tester' },
      ...(senderChat ? { sender_chat: { id: senderChat, type: chatType } } : {}),
      chat: { id: chatId, type: chatType, ...(chatType === 'private' ? { first_name: 'Tester' } : { title: 'Test group' }) },
      date: 1795176000,
      ...(topicId ? { message_thread_id: topicId, is_topic_message: true } : {}),
      text,
    },
  };
}
