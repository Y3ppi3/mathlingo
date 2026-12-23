// Приёмник писем для сценариев на 127.0.0.1:2525: настоящие письма не уходят.
const net = require('net');

const inbox = [];

// Минимальный SMTP: принимает письмо и складывает текст в inbox.
function smtpSink() {
    const server = net.createServer((socket) => {
        let buffer = '', data = false, to = '';
        socket.write('220 sink\r\n');
        socket.on('data', (chunk) => {
            buffer += chunk.toString('latin1');
            for (;;) {
                if (data) {
                    const end = buffer.indexOf('\r\n.\r\n');
                    if (end < 0) return;
                    inbox.push({ to, raw: buffer.slice(0, end) });
                    buffer = buffer.slice(end + 5);
                    data = false;
                    socket.write('250 ok\r\n');
                    continue;
                }
                const eol = buffer.indexOf('\r\n');
                if (eol < 0) return;
                const line = buffer.slice(0, eol);
                buffer = buffer.slice(eol + 2);
                if (/^RCPT TO:/i.test(line)) to = line.replace(/^RCPT TO:\s*<?([^>]*)>?.*$/i, '$1');
                if (/^DATA/i.test(line)) { data = true; socket.write('354 go\r\n'); }
                else if (/^QUIT/i.test(line)) { socket.end('221 bye\r\n'); }
                else socket.write('250 ok\r\n');
            }
        });
    });
    return new Promise((resolve) => server.listen(2525, '127.0.0.1', () => resolve(server)));
}

function letterText(raw) {
    const [head, ...rest] = raw.split('\r\n\r\n');
    const body = rest.join('\r\n\r\n');
    if (/Content-Transfer-Encoding: base64/i.test(head)) return Buffer.from(body, 'base64').toString('utf8');
    if (/Content-Transfer-Encoding: quoted-printable/i.test(head)) {
        const bytes = body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
        return Buffer.from(bytes, 'latin1').toString('utf8');
    }
    return Buffer.from(body, 'latin1').toString('utf8');
}

module.exports = { smtpSink, letterText, inbox };
