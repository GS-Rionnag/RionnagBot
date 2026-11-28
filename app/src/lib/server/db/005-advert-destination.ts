/** The owner can locate a posted advert for manual cleanup after a cancellation. */
export const advertDestination = `
ALTER TABLE advert_queue ADD COLUMN destination_guild_id TEXT;
`;
