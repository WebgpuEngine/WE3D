import { mat4, Mat4, vec3, vec4 } from 'wgpu-matrix';
import { E_lightType, I_optionBaseLight } from './baseLight';
import { BaseLight } from './baseLight';
import { Scene } from '../scene/scene';
import { weVec3 } from '../base/coreDefine';

export interface IV_SpotLight extends I_optionBaseLight {
    position: weVec3;
    /**光的强度 ,wgsl，不受距离与立体角影响
     * 默认=1.0
     */
    intensity?: number;
    /**
     * 1、isLookat=false时， direction 是方向，
     * 2、isLookat=true时，  direction是lookat的位置，方向计算是direction-position
     */
    direction: weVec3;
    /**
     * direction 是方向还是lookAt
     * 如果是lookAt，direction 是lookAt的位置，否则是方向
     * 默认是lookat ，=true
     */
    isLookAt?: boolean;
    /**弧度制 */
    angle: number;
    /**弧度制 */
    angleOut?: number; //todo
}

export class SpotLight extends BaseLight {
    async readyForGPU(): Promise<void> {}
    _destroy(): void {
        throw new Error('Method not implemented.');
    }
    saveJSON() {
        throw new Error('Method not implemented.');
    }
    loadJSON(_json: any): void {
        throw new Error('Method not implemented.');
    }
    declare inputValues: IV_SpotLight;
    constructor(input: IV_SpotLight) {
        super(input, E_lightType.spot);
        this.inputValues = input;
        if (this.inputValues.isLookAt === undefined || this.inputValues.isLookAt === true) {
            this.Direction = vec3.normalize(
                vec3.sub(this.inputValues.direction, this.worldPosition),
            );
        }
    }

    // generateShadowMap(_device: GPUDevice): shadowMap {
    //     throw new Error("Method not implemented.");
    // }

    updateMVP(scene: Scene): Mat4[] {
        if (this.inputValues.isLookAt !== false) {
            this.Direction = vec3.normalize(
                vec3.sub(this.inputValues.direction, this.worldPosition),
            );
        }
        const direction = this.Direction as ReturnType<typeof vec3.create>;
        const matrix = mat4.identity();

        if (this.Shadow) {
            const sphere = scene.getBoundingSphere();
            if (sphere) {
                const back = vec3.normalize(vec3.negate(direction));
                const referenceUp =
                    Math.abs(back[1]) >= 0.999 ? [0, 0, -Math.sign(back[1])] : [0, 1, 0];
                const right = vec3.normalize(vec3.cross(referenceUp, back));
                const up = vec3.cross(back, right);
                matrix.set(right, 0);
                matrix.set(up, 4);
                matrix.set(back, 8);
                matrix.set(this.worldPosition, 12);

                //p0 sphere 原点
                const p0 = vec4.transformMat4(
                    vec4.create(sphere.position[0], sphere.position[1], sphere.position[2], 1),
                    mat4.invert(matrix),
                );
                const projectionMatrix = mat4.perspective(
                    this.inputValues.angleOut! * 2.1,
                    1,
                    0.25,
                    p0[2] + sphere.radius * 2 + this.epsilon,
                ); //todo,分析：near ,需要大于0.5，否则会被裁掉
                if (this.scene.reversedZ.isReversedZ) {
                    const reversedZ = mat4.create(
                        1.0,
                        0.0,
                        0.0,
                        0.0,
                        0.0,
                        1.0,
                        0.0,
                        0.0,
                        0.0,
                        0.0,
                        -1.0,
                        0.0,
                        0.0,
                        0.0,
                        1.0,
                        1.0,
                    );
                    mat4.multiply(reversedZ, projectionMatrix, projectionMatrix);
                }
                const MVP = mat4.multiply(projectionMatrix, mat4.invert(matrix));
                // const MVP = mat4.multiply(projectionMatrix, matrix);
                return [MVP];
            }
        }

        return [matrix];
    }
}
