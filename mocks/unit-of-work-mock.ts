import { JestMock } from "@mosconautas/test";
import type { IUnitOfWorkCommiter, IUnitOfWorkInitializer, IUnitOfWorkRollbacker } from "../src";

export class UnitOfWorkCommiterMock extends JestMock implements IUnitOfWorkCommiter {
    public get commit() {
        return this.that;
    }
}

export class UnitOfWorkRollbackerMock extends JestMock implements IUnitOfWorkRollbacker {
    public get rollback() {
        return this.that;
    }
}

export class UnitOfWorkInitializerMock extends JestMock implements IUnitOfWorkInitializer {
    public isInitialized = false;

    public get initialize() {
        return this.that;
    }
}
