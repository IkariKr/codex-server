type Port = { postMessage(data: string): void; onmessage: ((event: MessageEvent<string>) => void) | null }
const port = typeof window === 'undefined' ? undefined : (window as Window & {CodexFiles?:Port}).CodexFiles
export const hasAndroidFiles = !!port

export function exportAndroidFile(action: 'save' | 'share', threadId: string, path: string, name: string) {
  port?.postMessage(JSON.stringify({action, threadId, path, name}))
}

type Receiver = (text: string, files: File[]) => void
let receiver: Receiver | undefined
let target: Receiver | undefined
let files: File[] = []
let chunks: BlobPart[] = []

// Only the native app supplies this origin-bound port. The native confirmation precedes any data.
if (port) port.onmessage = ({data}) => {
  const message = JSON.parse(data)
  if (message.type === 'start') {
    target = receiver
    files = []
    chunks = []
  }
  if (message.type === 'cancel' || !target || receiver !== target) {
    files = []
    chunks = []
    target = undefined
    return
  }
  if (message.type === 'chunk') {
    chunks.push(Uint8Array.from(atob(message.data), c => c.charCodeAt(0)))
  } else if (message.type === 'file') {
    files.push(new File(chunks, message.name, {type: message.mime || 'application/octet-stream'}))
    chunks = []
  } else if (message.type === 'end') {
    target(message.text, files)
    target = undefined
    files = []
  }
  port.postMessage('{"action":"ack"}')
}

export function receiveAndroidFiles(handler: Receiver) {
  if (!port) return
  receiver = handler
  port.postMessage('{"action":"ready"}')
  return () => {
    if (receiver === handler) receiver = undefined
  }
}
