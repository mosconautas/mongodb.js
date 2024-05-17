import { type ICaching, CachingBase } from "@mosconautas/caching";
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
        options?: { defaultValue?: T; parse?(value: string): T }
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
        }
    ): Promise<boolean> {
        const val = this.stringify(value, options?.stringify);

        return await this._collection
            .updateOne(
                { _id: key },
                {
                    $set: {
                        value: val,
                        expires: options?.timeToLiveInSeconds ? Date.now() + options.timeToLiveInSeconds * 1000 : null,
                    },
                },
                { upsert: true }
            )
            .then((result) => result.upsertedCount === 1);
    }

    public async has(key: string): Promise<boolean> {
        return this._collection.countDocuments({ _id: key }).then((count) => count === 1);
    }

    public async delete(key: string): Promise<boolean> {
        return this._collection.deleteOne({ _id: key }).then((deleted) => deleted.deletedCount === 1);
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
    }
}
