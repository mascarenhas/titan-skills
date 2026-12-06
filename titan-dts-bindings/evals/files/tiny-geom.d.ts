// Type definitions for tiny-geom 1.2
// Project: https://example.invalid/tiny-geom

declare module "tiny-geom" {
    export const VERSION: string;

    export class Vec3 {
        constructor(x?: number, y?: number, z?: number);
        x: number;
        y: number;
        z: number;
        set(x: number, y: number, z: number): this;
        length(): number;
        toArray(): [number, number, number];
        clone<T extends Vec3>(this: T): T;
    }

    export interface MaterialParameters {
        color?: number | string;
        opacity?: number;
        wireframe?: boolean;
        [extra: string]: unknown;
    }

    export class Material {
        constructor(params?: MaterialParameters);
        color: number;
        opacity: number;
        wireframe: boolean;
    }

    export class Mesh<TMaterial extends Material = Material> {
        constructor(name: string, material: TMaterial);
        name: string;
        material: TMaterial;
        readonly position: Vec3;
        children: Mesh[];
        visible: boolean;
        add(...children: Mesh[]): this;
        readonly childCount: number;
        traverse(callback: (mesh: Mesh) => void): void;
    }

    export function describe(mesh: Mesh): string;

    export function loadLabel(
        url: string,
        options?: { signal?: AbortSignal; retries?: number },
    ): Promise<string>;
}
