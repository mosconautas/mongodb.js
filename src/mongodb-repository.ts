import {
    RepositoryBase,
    type Conditions,
    type Filter,
    type FilterMany,
    type FilterPage,
    type IReadRepository,
    type IUnitOfWork,
    type IWriteRepository,
    type Page,
    type Where,
} from "@mosconautas/database";
import { DomainException } from "@mosconautas/error";
import { MongoServerError, type ClientSession, type Collection, type Filter as MongoFilter } from "mongodb";
import { MongodbMapper } from "./mongodb-mapper";

export class MongodbRepository<T extends { id: string }, S extends { _id: string }>
    extends RepositoryBase<T, S>
    implements IReadRepository<T>, IWriteRepository<T>
{
    constructor(
        protected readonly _mapper: MongodbMapper<T, S>,
        protected readonly _collection: Collection<any>,
        protected readonly _unitOfWork?: IUnitOfWork<ClientSession>
    ) {
        super(_mapper);

        if (!(this._mapper instanceof MongodbMapper)) {
            throw new Error("Mapper must be an instance of MongodbMapper");
        }

        _mapper.indexes?.(_collection);
    }

    public async find(filter?: FilterMany<T>): Promise<T[]> {
        const pageSize = super._resolvePageSize(filter);
        const cursor = this._collection.find(this._convertWhereToFilter(filter?.where ?? []));

        if (filter?.orderBy) {
            for (const [key, direction] of filter.orderBy) {
                cursor.sort({
                    [this._mapper.wrapIdentifier(key)]: direction === "desc" ? -1 : 1,
                });
            }
        }

        return await cursor
            .limit(pageSize)
            .toArray()
            .then((docs) => Promise.all(docs.map((doc) => this._toEntity(doc))));
    }

    public async findById(id: string | number): Promise<T | null>;
    public async findById(ids: Array<string | number>): Promise<T[]>;
    public async findById(ids: string | number | Array<string | number>): Promise<T | null | T[]> {
        if (Array.isArray(ids)) {
            return await this.find({ where: [["id" as any, "in", ids]] });
        }

        return await this.findOne({ where: [["id" as any, "==", ids]] });
    }

    public async findOne(filter: Filter<T>): Promise<T | null> {
        return await this._collection.findOne(this._convertWhereToFilter(filter.where)).then((document) => {
            if (!document) {
                return null;
            }

            return this._toEntity(document);
        });
    }

    public async paginate(input?: FilterPage<T>): Promise<Page<T>> {
        const page = Number.isNaN(input?.page) ? 0 : input?.page ?? 0;
        const pageSize = super._resolvePageSize(input);
        const filter = this._convertWhereToFilter(input?.where);

        const cursor = this._collection.find(filter);

        if (input?.orderBy) {
            for (const [key, direction] of input.orderBy) {
                cursor.sort({
                    [this._mapper.wrapIdentifier(key)]: direction === "desc" ? -1 : 1,
                });
            }
        }

        const total = await this._collection.countDocuments(filter);
        const data = await cursor
            .skip(page * pageSize)
            .limit(pageSize)
            .toArray()
            .then((docs) => Promise.all(docs.map((doc) => this._toEntity(doc))));

        return {
            data: data,
            total: total,
        };
    }

    public async insert(entity: T, context?: object): Promise<{ inserted: boolean; entity: T }> {
        const schema = await this._toJSON(entity, Object.assign({ isCreate: true }, context));
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .insertOne(schema, { session: session })
            .then((result) => ({
                entity: entity,
                inserted: result.acknowledged === true,
            }))
            .catch((error) => {
                if (error instanceof MongoServerError) {
                    switch (error.code) {
                        case 11000:
                            throw new DomainException("mongodb/duplicate", error.message);
                    }
                }

                throw error;
            });
    }

    public async update(entity: T, context?: object): Promise<{ updated: boolean; entity: T }> {
        const schema = await this._toJSON(entity, context);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .updateOne({ _id: entity.id.toString() }, { $set: schema }, { session: session })
            .then((result) => {
                return {
                    entity: entity,
                    updated: result.modifiedCount === 1,
                };
            });
    }

    public async save(entity: T, context?: any): Promise<{ saved: boolean; entity: T }> {
        const schema = await this._toJSON(entity, context);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .updateOne({ _id: entity.id.toString() }, { $set: schema }, { upsert: true, session: session })
            .then((result) => {
                return {
                    entity: entity,
                    saved: result.modifiedCount === 1,
                };
            });
    }

    public async delete(entity: T): Promise<{ deleted: boolean; entity: T }> {
        const deleted = await this._deleteById(entity.id);

        return {
            deleted: deleted,
            entity: entity,
        };
    }

    public async deleteById(id: string | number): Promise<boolean>;
    public async deleteById(ids: Array<string | number>): Promise<boolean[]>;
    public async deleteById(ids: string | number | Array<string | number>): Promise<boolean | boolean[]> {
        if (Array.isArray(ids)) {
            return await Promise.all(ids.map((i) => this._deleteById(i)));
        }

        return await this._deleteById(ids);
    }

    protected async _deleteById(id: string | number): Promise<boolean> {
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .deleteOne({ _id: id.toString() }, { session: session })
            .then((result) => result.deletedCount === 1);
    }

    protected _convertWhereToFilter(where?: Where<T>): MongoFilter<any> {
        if (where === undefined || where === null) {
            return {};
        }

        if (where.length === 1) {
            return this._convertConditionToWhere(where[0][0] as string, where[0][1] as Conditions, where[0][2]);
        }

        const filter: MongoFilter<T> = {};

        for (let i = 0; i < where.length; i++) {
            if (typeof where[i] === "string") {
                continue;
            }

            const condition = this._convertConditionToWhere(
                where[i][0] as string,
                where[i][1] as Conditions,
                where[i][2]
            );
            switch (where[i - 1]?.[0]?.toString().toUpperCase()) {
                case "|":
                case "||":
                case "OR":
                    filter.$or = Object.assign({}, filter.$or, condition);
                    break;
                case "&":
                case "&&":
                case "AND":
                    filter.$and = Object.assign({}, filter.$and, condition);
                    break;
                default:
                    Object.assign(filter, condition);
            }
        }

        return filter;
    }

    protected _convertConditionToWhere(key: string, condition: Conditions, value: any): MongoFilter<any> {
        switch (condition) {
            case "=":
            case "==":
                return { [this._mapper.wrapIdentifier(key)]: { $eq: value } };
            case "!=":
                return { [this._mapper.wrapIdentifier(key)]: { $ne: value } };
            case "<":
                return { [this._mapper.wrapIdentifier(key)]: { $lt: value } };
            case "<=":
                return { [this._mapper.wrapIdentifier(key)]: { $lte: value } };
            case ">":
                return { [this._mapper.wrapIdentifier(key)]: { $gt: value } };
            case ">=":
                return { [this._mapper.wrapIdentifier(key)]: { $gte: value } };
            case "in":
                return { [this._mapper.wrapIdentifier(key)]: { $in: value } };
            case "not-in":
                return { [this._mapper.wrapIdentifier(key)]: { $nin: value } };
            case "contains":
                return {
                    [this._mapper.wrapIdentifier(key)]: { $elemMatch: { $eq: value } },
                };
            case "not-contains":
                return {
                    [this._mapper.wrapIdentifier(key)]: {
                        $not: { $elemMatch: { $eq: value } },
                    },
                };
            case "like":
                return {
                    [this._mapper.wrapIdentifier(key)]: {
                        $regex: new RegExp(`.*${value}.*`, "i"),
                    },
                };
            default:
                throw new Error(`Operation '${condition}' not supported`);
        }
    }
}
