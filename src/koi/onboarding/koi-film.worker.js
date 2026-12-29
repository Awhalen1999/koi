/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/* The film Koi opens with, under the setup's first page: black, one wide band
 * of ember light crossing it, black again with only the mark, and then the
 * black fading evenly to the window's own glass.
 *
 * This file draws the light and the black; the mark and the words over them
 * are the page's, on koi-onboarding.css's clock. It is a worker because the
 * main thread is busy starting Koi, and the film must not stutter. */

// One triangle, large enough to cover the canvas.
const CANVAS = `#version 300 es
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = vec4(corner * 4.0 - 1.0, 0, 1);
}`;

const FILM = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time; // in seconds
out vec4 color;

// From 0 to 1 while x goes from a to b, too smooth for either end to show.
float ramp(float a, float b, float x) {
  x = clamp((x - a) / (b - a), 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

float glow(float x, float width) {
  return exp(-x * x / (width * width));
}

float random(vec2 p) {
  vec3 q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  // The window is 1 tall with 0 in its middle. The band leans, and travels
  // from the top left corner to the bottom right one.
  vec2 p = (gl_FragCoord.xy - size / 2.0) / size.y * vec2(1, -1);
  vec2 way = vec2(cos(0.42), sin(0.42));
  float across = dot(p, way);
  float along = dot(p, vec2(-way.y, way.x));
  float corner = dot(vec2(size.x / size.y, 1) / 2.0, way);

  // The band: a wide red, orange inside it and a warmer middle, a little bent.
  float t = clamp((time + 0.15) / 3.75, 0.0, 1.0);
  float middle = corner * 1.83 * (t + smoothstep(0.0, 1.0, t) - 1.0);
  float d = across - middle
    + 0.05 * sin(along * 2.1 + time * 0.25)
    + 0.02 * sin(along * 4.7 - time * 0.4);
  vec3 light = vec3(0.90, 0, 0) * pow(1.0 + d * d / 0.116, -1.3)
    + vec3(0, 0.34, 0.05) * glow(d, 0.20)
    + vec3(0, 0.10, 0.04) * glow(d, 0.09);
  // Its glow comes up from black and is gone before the black fades.
  light *= ramp(0.0, 0.7, time) * ramp(3.2, 2.4, time);
  float black = ramp(4.7, 3.5, time);

  // Film grain, 24 frames a second, on a black just light enough to show it. A
  // trace of it stays on the bare glass: without it the fade ends in faint
  // lines, one for each step of 8-bit color.
  vec2 g = gl_FragCoord.xy + floor(time * 24.0) * 17.0;
  float grain = random(g) + random(g + 71.3) - 1.0;
  color = vec4((light + 0.025) * black, black)
    + grain * mix(0.009, 0.065, black);
}`;

onmessage = ({ data: { canvas, still } }) => {
  const gl = canvas.getContext("webgl2");
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, CANVAS],
    [gl.FRAGMENT_SHADER, FILM],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.uniform2f(
    gl.getUniformLocation(program, "size"),
    canvas.width,
    canvas.height
  );

  const time = gl.getUniformLocation(program, "time");
  const draw = seconds => {
    gl.uniform1f(time, seconds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  // A new copy of Koi waits a second or two for its first WebGL, while macOS
  // builds what it needs, so the page starts its half only after this frame.
  draw(0);
  gl.finish();
  postMessage("ready");

  onmessage = () => {
    let start;
    const play = now => {
      start ??= now;
      // With motion off, one frame: the band beside the mark it has just lit.
      draw(still ? 2 : (now - start) / 1000);
      if (!still) {
        requestAnimationFrame(play);
      }
    };
    requestAnimationFrame(play);
  };
};
