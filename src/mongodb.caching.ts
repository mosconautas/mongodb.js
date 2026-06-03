import { type ICaching, CachingBase, ItemStat } from "@mosconautas/caching";
import type { Collection } from "mongodb";

export class MongodbCaching extends CachingBase implements ICaching {
    constructor(private readonly _collection: Collection<MongoCaching.Document>) {
        super();
    }

    public async get(key: string): Promise<string | null>;
    public async get<T = object>(key: string, options?: { parse?(value: string): T }): Promise<T | null>;
    public async get<T = object>(key: string, options?: { defaultValue: T; parse?(value: string): T }): Promise<T>;
    public async get<T = object>(
        key: string,
        options?: { defaultValue?: T; parse?(value: string): T },
    ): Promise<T | string | null> {
        const value = await this._collection.findOne({ _id: key });
        if (!value) {
            return options?.defaultValue ?? null;
        }

        if (value.expires !== null && value.expires < Date.now()) {
            await this.delete(key);

            return options?.defaultValue ?? null;
        }

        return options?.parse ? options.parse(value.value) : value.value;
    }

    public async set<T = string | object>(
        key: string,
        value: T,
        options?: {
            stringify?(value: T): string;
            timeToLiveInSeconds?: number;
        },
    ): Promise<boolean> {
        const val = this.stringify(value, options?.stringify);

        return await this._collection
            .updateOne(
                { _id: key },
                {
                    $set: {
                        value: val,
                        storedAt: Date.now(),
                        expires: options?.timeToLiveInSeconds ? Date.now() + options.timeToLiveInSeconds * 1000 : null,
                    },
                },
                { upsert: true },
            )
            .then((result) => result.upsertedCount === 1);
    }

    public async has(key: string): Promise<boolean> {
        return this._collection.countDocuments({ _id: key }).then((count) => count === 1);
    }

    public async delete(key: string): Promise<boolean> {
        return this._collection.deleteOne({ _id: key }).then((deleted) => deleted.deletedCount === 1);
    }

    public async keys(): Promise<string[]> {
        return this._collection
            .find()
            .map((doc) => doc._id)
            .toArray();
    }

    public async stats(): Promise<{ keys: number; size: number }>;
    public async stats(key: string): Promise<ItemStat | null>;
    public async stats(key?: unknown): Promise<{ keys: number; size: number } | ItemStat | null> {
        if (typeof key === "string") {
            const doc = await this._collection.findOne({ _id: key });

            if (!doc) {
                return null;
            }

            return {
                value: doc.value,
                storedAt: doc.storedAt,
                expiresAt: doc.expires,
            };
        }

        const keys = await this.keys();
        const size = keys.reduce((acc, key) => acc + key.length, 0);

        return {
            keys: keys.length,
            size: size,
        };
    }

    public async clear(): Promise<void> {
        await this._collection.drop();
    }
}

export namespace MongoCaching {
    export interface Document {
        _id: string;
        value: string;
        expires: number | null;
        storedAt: number;
    }
}
