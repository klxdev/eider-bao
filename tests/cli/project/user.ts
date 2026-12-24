import A, { v } from './dep';
export const use = () => [new A().hi(), v];
