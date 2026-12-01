import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularPuntaje } from '../src/modules/puntaje/reputacion.js';

test('calcularPuntaje limita el resultado al intervalo de 0 a 5', () => {
  assert.equal(calcularPuntaje(1, 1), 0);
  assert.equal(calcularPuntaje(6, 0), 5);
  assert.equal(calcularPuntaje(4, 0.25), 3.5);
});
