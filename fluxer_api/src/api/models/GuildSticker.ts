// SPDX-License-Identifier: AGPL-3.0-or-later

import type {GuildID, StickerID, UserID} from '@app/api/BrandedTypes';
import type {GuildStickerRow} from '@app/api/database/types/GuildTypes';

export class GuildSticker {
	readonly guildId: GuildID;
	readonly id: StickerID;
	readonly name: string;
	readonly description: string | null;
	readonly animated: boolean;
	readonly format: string | null;
	readonly tags: Array<string>;
	readonly creatorId: UserID;
	readonly version: number;

	constructor(row: GuildStickerRow) {
		this.guildId = row.guild_id;
		this.id = row.sticker_id;
		this.name = row.name;
		this.description = row.description ?? null;
		this.animated = row.animated;
		// In the Postgres store a row with no format, made before formats were recorded or written without one,
		// lacks the key; toRow() still needs a value, as the by-sticker-id insert refuses an undefined column.
		this.format = row.format ?? null;
		this.tags = row.tags ?? [];
		this.creatorId = row.creator_id;
		this.version = row.version;
	}

	toRow(): GuildStickerRow {
		return {
			guild_id: this.guildId,
			sticker_id: this.id,
			name: this.name,
			description: this.description,
			animated: this.animated,
			format: this.format,
			tags: this.tags.length > 0 ? this.tags : null,
			creator_id: this.creatorId,
			version: this.version,
		};
	}
}
