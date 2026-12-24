// What is an IP address, and what is not.
import net from 'node:net';
import http from 'node:http';
const texts = ['127.0.0.1', '01.2.3.4', '1.2.3', '1.2.3.4.', '256.1.1.1', '1.2.3.4.5', ' 1.2.3.4', '1.2.3.4\n', '::', '::1', '1::', ':1', '1:', ':::', '1::2::3', '2001:252::1::2008:6', '1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7::', '::2:3:4:5:6:7:8', '1::3:4:5:6:7:8', '1:2:3:4::5:6:7:8',
  '::ffff:1.2.3.4', '::1.2.3.4', '1:2:3:4:5:6:1.2.3.4', '1:2:3:4:5:6:7:1.2.3.4', '1.2.3.4::', '::1.2.3.4:5', '::01.2.3.4', '12345::', 'g::', 'fe80::1%eth0', 'fe80::1%', '::1%a b', '[::1]', '', 'x', 0, null, undefined];
for (const text of texts) console.log(JSON.stringify(text), net.isIP(text), net.isIPv4(text), net.isIPv6(text));
const agent = new http.Agent();
for (const options of [undefined, {}, { host: 'a', port: 80 }, { host: 'a', port: 80, localAddress: '::1', family: 6 }, { host: 'a', family: 0 }, { socketPath: '/s' }]) console.log(agent.getName(options));
