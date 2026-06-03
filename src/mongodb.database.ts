import { IDatabase } from "@mosconautas/database";
import { Db, MongoClient, type Collection, type Document, type MongoClientOptions } from "mongodb";

export class MongodbDatabase implements IDatabase<MongoClient, string | (MongoClientOptions & { url: string })> {
    private _driver: MongoClient | null;
    public get driver() {
        if (!this._driver) {
            throw new Error("Mongodb is not initialized or not installed dependencies 'mongodb'");
        }

        return this._driver;
    }

    constructor() {
        this._driver = null;
    }

    public async config(urlOrSettings: string | (MongoClientOptions & { url: string })) {
        if (typeof urlOrSettings === "string") {
            this._driver = await new MongoClient(urlOrSettings).connect();
        } else {
            this._driver = await new MongoClient(urlOrSettings.url, urlOrSettings).connect();
        }
    }

    public collection<T extends Document>(path: string): Collection<T> {
        return this.database().collection<T>(path);
    }

    public database(name?: string): Db {
        return this.driver.db(name);
    }
}
