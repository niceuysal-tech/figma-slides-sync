// Show UI immediately with default size — resize once persisted size loads
figma.showUI(__html__, { width: 760, height: 620, title: 'Slides Sync' });
figma.clientStorage.getAsync('ui-size').then((size) => {
  if (size && size.w && size.h) figma.ui.resize(size.w, size.h);
});

function getSelectedFrames() {
  const exportable = ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION', 'INSTANCE', 'GROUP'];
  return figma.currentPage.selection
    .filter(n => exportable.includes(n.type) && typeof n.exportAsync === 'function')
    .map(n => ({ id: n.id, name: n.name, width: n.width, height: n.height }));
}

figma.ui.onmessage = async (msg) => {
  switch (msg.type) {
    case 'get-selection': {
      figma.ui.postMessage({ type: 'selection', frames: getSelectedFrames() });
      break;
    }

    case 'export-frames': {
      const results = [];
      for (const frameId of msg.frameIds) {
        const node = figma.getNodeById(frameId);
        if (!node) continue;
        try {
          const bytes = await node.exportAsync({
            format: 'PNG',
            constraint: { type: 'SCALE', value: 2 }
          });
          results.push({ id: frameId, bytes: Array.from(bytes), name: node.name });
        } catch (e) {
          figma.ui.postMessage({ type: 'export-error', frameId, error: e.message });
        }
        figma.ui.postMessage({ type: 'export-progress', frameId, name: node.name });
      }
      figma.ui.postMessage({ type: 'frames-exported', results });
      break;
    }

    case 'load-mappings': {
      const mappings = await figma.clientStorage.getAsync('slide-mappings') || {};
      figma.ui.postMessage({ type: 'mappings', mappings });
      break;
    }

    case 'save-mappings': {
      await figma.clientStorage.setAsync('slide-mappings', msg.mappings);
      figma.ui.postMessage({ type: 'mappings-saved' });
      break;
    }

    case 'resize-ui': {
      const w = Math.max(500, Math.min(1600, Math.round(msg.w)));
      const h = Math.max(400, Math.min(1200, Math.round(msg.h)));
      figma.ui.resize(w, h);
      await figma.clientStorage.setAsync('ui-size', { w, h });
      break;
    }

    case 'open-url': {
      figma.openExternal(msg.url);
      break;
    }

    case 'storage-set': {
      if (msg.value === null) {
        await figma.clientStorage.deleteAsync(msg.key);
      } else {
        await figma.clientStorage.setAsync(msg.key, msg.value);
      }
      break;
    }

    case 'storage-get-all': {
      const clientId = await figma.clientStorage.getAsync('ss_client_id');
      const redirectUri = await figma.clientStorage.getAsync('ss_redirect_uri');
      const token = await figma.clientStorage.getAsync('ss_token');
      const workerUrl = await figma.clientStorage.getAsync('ss_worker_url');
      const workerSecret = await figma.clientStorage.getAsync('ss_worker_secret');
      figma.ui.postMessage({ type: 'storage-hydrate', clientId, redirectUri, token, workerUrl, workerSecret });
      break;
    }

    case 'notify': {
      figma.notify(msg.message, { error: msg.error });
      break;
    }

    case 'close': {
      figma.closePlugin();
      break;
    }
  }
};

figma.on('selectionchange', () => {
  figma.ui.postMessage({ type: 'selection', frames: getSelectedFrames() });
});

// Send initial selection
figma.ui.postMessage({ type: 'selection', frames: getSelectedFrames() });
