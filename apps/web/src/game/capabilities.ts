export interface Capabilities {
  webgl2: boolean;
  renderer: string;
  /** True when the browser is drawing on the CPU. */
  software: boolean;
  browser: string;
  devicePixelRatio: number;
}

export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name);
}

export function detectCapabilities(): Capabilities {
  const gl = document.createElement('canvas').getContext('webgl2');
  let renderer = 'not exposed';
  if (gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || renderer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return {
    webgl2: gl !== null,
    renderer,
    software: isSoftwareRenderer(renderer),
    browser: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
  };
}
