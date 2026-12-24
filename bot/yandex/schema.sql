-- Схема памяти разговора бота (YDB serverless, РФ).
-- Согласие и история хранятся не более 30 минут, затем удаляются автоматически (TTL).
-- Выполнить один раз в консоли YDB (SQL) или через yc ydb script.

CREATE TABLE bot_sessions (
    chat_id    Uint64,
    consent    Bool,
    history    Utf8,
    updated_at Timestamp,
    PRIMARY KEY (chat_id)
);

-- Автоудаление записей старше 30 минут по полю updated_at
ALTER TABLE bot_sessions SET TTL Interval('PT30M') ON updated_at;