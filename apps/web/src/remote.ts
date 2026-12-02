import { RemoteSource, type RemoteClient } from '@shotlab/sources'
import { desktop, type RemoteConnectRequest } from './desktop'

/** The desktop app's FTP/FTPS/SFTP connection as a RemoteClient (every call goes to the main process, which does the networking). */
function client(sessionId: string): RemoteClient {
  const d = desktop!.remote
  return {
    list: (dir) => d.list(sessionId, dir),
    read: (path) => d.read(sessionId, path),
    readRange: (path, offset, length) => d.readRange(sessionId, path, offset, length),
    write: (path, bytes) => d.write(sessionId, path, bytes),
    close: () => void d.close(sessionId).catch(() => undefined)
  }
}

/** Connect and wrap the session as a PhotoSource. Throws the server's or main process's message (wrong password, host key changed...). */
export async function connectRemote(id: string, req: RemoteConnectRequest): Promise<RemoteSource> {
  const { sessionId, label, profileId, protocol } = await desktop!.remote.connect(req)
  return new RemoteSource(id, client(sessionId), label, protocol === 'sftp' ? 'sftp' : 'ftp', profileId)
}
