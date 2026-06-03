import {
    ComparisonOperator,
    IDatabase,
    MatchKeysAndValues,
    RepositoryBase,
    type Filter,
    type FilterMany,
    type FilterPage,
    type IReadRepository,
    type IUnitOfWork,
    type IWriteRepository,
    type Page,
    type Predicate,
} from "@mosconautas/database";
import { DomainException } from "@mosconautas/error";
import { NestedKeyOf } from "@mosconautas/types";
import { Collection, MongoClient, MongoServerError, type ClientSession, type Filter as MongoFilter } from "mongodb";
import { MongodbMapper } from "./mongodb.mapper";
import { MongodbUnitOfWork } from "./mongodb.unit-of-work";

export class MongodbRepository<T extends { id: string }, S extends { _id: string }>
    extends RepositoryBase<T, S>
    implements IReadRepository<T>, IWriteRepository<T>
{
    constructor(
        protected readonly _db: IDatabase<MongoClient>,
        protected readonly _mapper: MongodbMapper<T, S>,
        protected readonly _collection: Collection<any>,
        protected readonly _unitOfWork: IUnitOfWork<ClientSession> = new MongodbUnitOfWork(_db),
    ) {
        super(_mapper);

        if (!(this.mapper instanceof MongodbMapper)) {
            throw new Error("Mapper must be an instance of MongodbMapper");
        }

        _mapper.initialize(_db).then(() => _mapper.indexes?.(_collection));
    }

    public async find(filter?: FilterMany<T>): Promise<T[]> {
        const pageSize = super._resolvePageSize(filter);
        const cursor = this._collection.find(this._convertPredicateToFilter(filter?.where ?? []));

        if (filter?.orderBy) {
            for (const [key, direction] of filter.orderBy) {
                cursor.sort({
                    [this.mapper.wrapIdentifier(key)]: direction === "desc" ? -1 : 1,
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
        return await this._collection.findOne(this._convertPredicateToFilter(filter.where)).then((document) => {
            if (!document) {
                return null;
            }

            return this._toEntity(document);
        });
    }

    public async paginate(input?: FilterPage<T>): Promise<Page<T>> {
        const page = Number.isNaN(input?.page) ? 0 : (input?.page ?? 0);
        const pageSize = super._resolvePageSize(input);
        const filter = this._convertPredicateToFilter(input?.where);

        const cursor = this._collection.find(filter);

        if (input?.orderBy) {
            for (const [key, direction] of input.orderBy) {
                cursor.sort({
                    [this.mapper.wrapIdentifier(key)]: direction === "desc" ? -1 : 1,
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

    public async count(filter?: Filter<T> | undefined): Promise<number> {
        return await this._collection.countDocuments(this._convertPredicateToFilter(filter?.where));
    }

    public async insert(entity: T, context?: any): Promise<{ inserted: boolean; entity: T }>;
    public async insert(entities: T[], context?: any): Promise<{ inserted: boolean; entity: T }[]>;
    public async insert(
        entityOrList: T | T[],
        context?: any,
    ): Promise<{ inserted: boolean; entity: T } | { inserted: boolean; entity: T }[]> {
        if (Array.isArray(entityOrList)) {
            const schemas = await Promise.all(
                entityOrList.map(async (entity) => this._toJSON(entity, Object.assign({ isCreate: true }, context))),
            );
            const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

            return await this._collection
                .insertMany(schemas, { session: session })
                .then((result) =>
                    entityOrList.map((_, i) => ({
                        inserted: result.insertedIds[i] !== undefined,
                        entity: entityOrList[i],
                    })),
                )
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

        const schema = await this._toJSON(entityOrList, context);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .insertOne(schema, { session: session })
            .then((result) => ({
                entity: entityOrList,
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

    public async update(entity: T, context?: any): Promise<{ updated: boolean; entity: T }>;
    public async update(entities: T[], context?: any): Promise<{ updated: boolean; entity: T }[]>;
    public async update(
        entityOrList: T | T[],
        context?: any,
    ): Promise<{ updated: boolean; entity: T } | { updated: boolean; entity: T }[]> {
        if (Array.isArray(entityOrList)) {
            const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

            return await Promise.all(
                entityOrList.map(async (entity) => {
                    const schema = await this._toJSON(entity, context);

                    return this._collection
                        .updateOne({ _id: entity.id.toString() }, { $set: schema }, { session: session })
                        .then((result) => ({
                            entity: entity,
                            updated: result.modifiedCount === 1,
                        }));
                }),
            );
        }

        const schema = await this._toJSON(entityOrList, context);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .updateOne({ _id: entityOrList.id.toString() }, { $set: schema }, { session: session })
            .then((result) => {
                return {
                    entity: entityOrList,
                    updated: result.modifiedCount === 1,
                };
            });
    }

    public async set(
        predicate: Predicate<T>,
        schema: MatchKeysAndValues<T>,
        context?: any,
    ): Promise<{ updated: boolean; total: number }> {
        const filter = this._convertPredicateToFilter(predicate);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        const mapper = (schema: MatchKeysAndValues<T>) => {
            const mapped: Record<string, any> = {};
            for (const k in schema) {
                mapped[this.mapper.wrapIdentifier(k)] = schema[k as NestedKeyOf<T>];
            }

            return mapped;
        };

        return await this._collection
            .updateMany(filter, { $set: mapper(schema) }, { session: session })
            .then((result) => ({
                updated: result.modifiedCount > 0,
                total: result.modifiedCount,
            }));
    }

    public async save(entity: T, context?: any): Promise<{ saved: boolean; entity: T }>;
    public async save(entities: T[], context?: any): Promise<{ saved: boolean; entity: T }[]>;
    public async save(
        entityOrList: T | T[],
        context?: any,
    ): Promise<{ saved: boolean; entity: T } | { saved: boolean; entity: T }[]> {
        if (Array.isArray(entityOrList)) {
            const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

            return await Promise.all(
                entityOrList.map(async (entity) => {
                    const schema = await this._toJSON(entity, context);

                    return this._collection
                        .updateOne({ _id: entity.id.toString() }, { $set: schema }, { upsert: true, session: session })
                        .then((result) => ({
                            entity: entity,
                            saved: result.modifiedCount === 1,
                        }));
                }),
            );
        }

        const schema = await this._toJSON(entityOrList, context);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .updateOne({ _id: entityOrList.id.toString() }, { $set: schema }, { upsert: true, session: session })
            .then((result) => {
                return {
                    entity: entityOrList,
                    saved: result.modifiedCount === 1,
                };
            });
    }

    public async delete(predicate: Predicate<T>): Promise<{ total: number }> {
        const filter = this._convertPredicateToFilter(predicate);
        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .deleteMany(filter, { session: session })
            .then((result) => ({ total: result.deletedCount }));
    }

    public async deleteById(id: string | number): Promise<boolean>;
    public async deleteById(ids: Array<string | number>): Promise<boolean[]>;
    public async deleteById(ids: string | number | Array<string | number>): Promise<boolean | boolean[]> {
        if (Array.isArray(ids)) {
            const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

            return await this._collection
                .deleteMany({ _id: { $in: ids } }, { session: session })
                .then((result) => ids.map(() => result.deletedCount === 1));
        }

        const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

        return await this._collection
            .deleteOne({ _id: ids }, { session: session })
            .then((result) => result.deletedCount === 1);
    }

    public _convertPredicateToFilter(predicate?: Predicate<T>): MongoFilter<any> {
        const filter: MongoFilter<any> = {};

        if (!predicate || predicate.length === 0) {
            return filter;
        }

        const conditions: { _: MongoFilter<any>[]; or: MongoFilter<any>[]; and: MongoFilter<any>[] } = {
            _: [],
            or: [],
            and: [],
        };

        for (let i = 0; i < predicate.length; i++) {
            const token = predicate[i];

            if (Array.isArray(token)) {
                const [field, operator, value] = token;
                const condition = this._convertConditionToWhere(field, operator, value);

                switch (predicate[i + 1] as string) {
                    case "|":
                    case "||":
                    case "or":
                        conditions.or.push(condition);

                        if (predicate[i + 2]) {
                            conditions.or.push(
                                this._convertConditionToWhere(predicate[i + 2] as Predicate<T>),
                            );

                            i += 2;
                        }
                        break;
                    case "&":
                    case "&&":
                    case "and":
                        conditions.or.push(condition);

                        if (predicate[i + 2]) {
                            conditions.or.push(
                                this._convertConditionToWhere(predicate.splice(i + 2, 1)[0] as Predicate<T>),
                            );
                        }
                        break;
                    default:
                        conditions.and.push(condition);
                        break;
                }
            } 
        }

        if (conditions.or.length > 0) {
            filter.$or = conditions.or;
        }

        if (conditions.and.length > 0) {
            filter.$and = conditions.and;
        }

        console.log(filter);

        return filter;
    }

    protected _convertConditionToWhere(where: Predicate<T>): MongoFilter<any>;
    protected _convertConditionToWhere(key: string, condition: ComparisonOperator, value: any): MongoFilter<any>;
    protected _convertConditionToWhere(): MongoFilter<any> {
        const [key, condition, value] = Array.isArray(arguments[0]) ? arguments[0] : arguments;

        switch (condition as ComparisonOperator & "like") {
            case "=":
            case "==":
                return { [this.mapper.wrapIdentifier(key)]: { $eq: value } };
            case "!=":
                return { [this.mapper.wrapIdentifier(key)]: { $ne: value } };
            case "<":
                return { [this.mapper.wrapIdentifier(key)]: { $lt: value } };
            case "<=":
                return { [this.mapper.wrapIdentifier(key)]: { $lte: value } };
            case ">":
                return { [this.mapper.wrapIdentifier(key)]: { $gt: value } };
            case ">=":
                return { [this.mapper.wrapIdentifier(key)]: { $gte: value } };
            case "in":
                return { [this.mapper.wrapIdentifier(key)]: { $in: value } };
            case "contains":
                return {
                    [this.mapper.wrapIdentifier(key)]: { $elemMatch: { $eq: value } },
                };
            case "like":
            case "match":
                return {
                    [this.mapper.wrapIdentifier(key)]: {
                        $regex: new RegExp(`.*${value}.*`, "i"),
                    },
                };
            default:
                throw new Error(`Operation '${condition}' not supported`);
        }
    }
}
