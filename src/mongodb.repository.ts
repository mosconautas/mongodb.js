import {
    ComparisonOperator,
    IDatabase,
    RepositoryBase,
    type Filter,
    type FilterMany,
    type FilterPage,
    type IReadRepository,
    type IUnitOfWork,
    type IWriteRepository,
    type Page,
    type Predicate
} from "@mosconautas/database";
import { DomainException } from "@mosconautas/error";
import { NestedKeyOf } from "@mosconautas/types";
import { Collection, MongoClient, MongoServerError, type ClientSession, type Filter as MongoFilter } from "mongodb";
import { MongodbMapper } from "./mongodb.mapper";
import { MongodbUnitOfWork } from "./mongodb.unit-of-work";

export class MongodbRepository<T extends { id: string }, S extends { _id: string }>
    extends RepositoryBase<T, S>
    implements IReadRepository<T>, IWriteRepository<T> {

    constructor(
        protected readonly _db: IDatabase<MongoClient>,
        protected readonly _mapper: MongodbMapper<T, S>,
        protected readonly _collection: Collection<any>,
        protected readonly _unitOfWork: IUnitOfWork<ClientSession> = new MongodbUnitOfWork(_db)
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
        const page = Number.isNaN(input?.page) ? 0 : input?.page ?? 0;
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

    public async insert(entity: T, context?: any): Promise<{ inserted: boolean; entity: T }>;
    public async insert(entities: T[], context?: any): Promise<{ inserted: boolean; entity: T }[]>;
    public async insert(
        entityOrList: T | T[],
        context?: any
    ): Promise<{ inserted: boolean; entity: T } | { inserted: boolean; entity: T }[]> {
        if (Array.isArray(entityOrList)) {
            const schemas = await Promise.all(
                entityOrList.map(async (entity) => this._toJSON(entity, Object.assign({ isCreate: true }, context)))
            );
            const session = this._unitOfWork?.isInitialized ? this._unitOfWork?.transaction : undefined;

            return await this._collection
                .insertMany(schemas, { session: session })
                .then((result) =>
                    entityOrList.map((_, i) => ({
                        inserted: result.insertedIds[i] !== undefined,
                        entity: entityOrList[i],
                    }))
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
        context?: any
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
                })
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

    public async save(entity: T, context?: any): Promise<{ saved: boolean; entity: T }>;
    public async save(entities: T[], context?: any): Promise<{ saved: boolean; entity: T }[]>;
    public async save(
        entityOrList: T | T[],
        context?: any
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
                })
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

    public delete(entity: T, context?: any): Promise<{ deleted: boolean; entity: T }>;
    public delete(entities: T[], context?: any): Promise<{ deleted: boolean; entity: T }[]>;
    public async delete(
        entityOrList: T | T[],
        context?: any
    ): Promise<{ deleted: boolean; entity: T } | { deleted: boolean; entity: T }[]> {
        if (Array.isArray(entityOrList)) {
            return this.deleteById(entityOrList.map((entity) => entity.id)).then((deleted) =>
                deleted.map((deleted, i) => ({
                    deleted: deleted,
                    entity: entityOrList[i],
                }))
            );
        }

        return this.deleteById(entityOrList.id).then((deleted) => ({
            deleted: deleted,
            entity: entityOrList,
        }));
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
        if (!predicate || predicate.length === 0) {
            return {};
        }

        const filters = predicate
            .map((where, index) => ({ index: index, filter: where }))
            .filter(({ filter }) => typeof filter !== "string");

        const filter: MongoFilter<T> = {
            $or: [],
            $and: [],
        };

        for (let i = 0; i < predicate.length; i++) {
            const operator = predicate[i];

            if (typeof operator !== "string") {
                continue;
            }

            let active: "$or" | "$and" | null = null;
            switch (operator.toLowerCase()) {
                case "|":
                case "||":
                case "or":
                    active = "$or";
                    break;
                case "&":
                case "&&":
                case "and":
                    active = "$and";
                    break;
            }

            if (active === null) {
                continue;
            }

            const left = filters.findIndex(({ index }) => index === i - 1);
            if (left !== -1) {
                const filterLeft = this._convertConditionToWhere(
                    filters[left].filter as [NestedKeyOf<T>, ComparisonOperator, any]
                );

                filters[left].index = -1;

                filter[active]?.push(filterLeft);
            }

            const right = filters.findIndex(({ index }) => index === i + 1);
            if (right !== -1) {
                const filterRight = this._convertConditionToWhere(
                    filters[right].filter as [NestedKeyOf<T>, ComparisonOperator, any]
                );

                filters[right].index = -1;

                filter[active]?.push(filterRight);
            }
        }

        if (filters.length > 0) {
            const rest = filters
                .filter(({ filter, index }) => index !== -1)
                .reduce((filters, { filter }) => {
                    return {
                        ...filters,
                        ...this._convertConditionToWhere(filter as [NestedKeyOf<T>, ComparisonOperator, any]),
                    };
                }, {});

            return {
                ...filter,
                ...rest,
            };
        }

        return filter;
    }

    protected _convertConditionToWhere(where: Predicate<T>): MongoFilter<any>;
    protected _convertConditionToWhere(key: string, condition: ComparisonOperator, value: any): MongoFilter<any>;
    protected _convertConditionToWhere(): MongoFilter<any> {
        const [key, condition, value] = Array.isArray(arguments[0]) ? arguments[0] : arguments;

        switch (condition) {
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
            case "not-in":
                return { [this.mapper.wrapIdentifier(key)]: { $nin: value } };
            case "contains":
                return {
                    [this.mapper.wrapIdentifier(key)]: { $elemMatch: { $eq: value } },
                };
            case "not-contains":
                return {
                    [this.mapper.wrapIdentifier(key)]: {
                        $not: { $elemMatch: { $eq: value } },
                    },
                };
            case "like":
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
