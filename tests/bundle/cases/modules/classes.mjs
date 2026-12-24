export class Shape { static made = []; #side; constructor(side) { this.#side = side; Shape.made.push(this); } area() { return this.#side ** 2; } }
export default class extends Shape {}
