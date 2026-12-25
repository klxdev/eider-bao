// util.parseArgs: what a command line says, by a description of the options.
const { check } = globalThis.__bao_internal;
const evaluated = !!__bao_system('eval');
const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);
const wrong = (code, message) => check.make(TypeError, `ERR_PARSE_ARGS_${code}`, message);

const checkOptions = (options) => {
  check.object(options, 'options');
  for (const [name, option] of Object.entries(options)) {
    const at = `options.${name}`;
    check.object(option, at);
    const type = own(option, 'type'), multiple = own(option, 'multiple'), standard = own(option, 'default');
    if (type !== 'string' && type !== 'boolean') throw check.invalidType(`${at}.type`, "('string'|'boolean')", type);
    if (Object.hasOwn(option, 'short')) {
      check.string(option.short, `${at}.short`);
      if (option.short.length !== 1) throw check.invalidValue(`${at}.short`, option.short, 'must be a single character');
    }
    if (Object.hasOwn(option, 'multiple')) check.boolean(multiple, `${at}.multiple`);
    if (standard === undefined) continue;
    if (!multiple) check[type](standard, `${at}.default`);
    else {
      if (!Array.isArray(standard)) throw check.invalidType(`${at}.default`, 'Array', standard);
      standard.forEach((value, i) => check[type](value, `${at}.default[${i}]`));
    }
  }
};

const read = (args, options) => {
  const typeOf = (name) => (Object.hasOwn(options, name) ? own(options[name], 'type') : undefined);
  const longOf = (short) => Object.keys(options).find((name) => own(options[name], 'short') === short) ?? short;
  const tokens = [];
  let index = 0;
  // An option that takes a value takes the next argument, whatever it looks like.
  const option = (name, rawName) => {
    const token = { kind: 'option', name, rawName, index, value: undefined, inlineValue: undefined };
    if (typeOf(name) === 'string' && args[index + 1] !== undefined && args[index + 1] !== null) { token.value = args[++index]; token.inlineValue = false; }
    tokens.push(token);
  };
  const withValue = (name, rawName, value) => tokens.push({ kind: 'option', name, rawName, index, value, inlineValue: true });
  for (; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--') {
      tokens.push({ kind: 'option-terminator', index });
      while (++index < args.length) tokens.push({ kind: 'positional', index, value: args[index] });
    } else if (arg.startsWith('--')) {
      const equals = arg.indexOf('=', 3);
      if (equals < 0) option(arg.slice(2), arg); else withValue(arg.slice(2, equals), arg.slice(0, equals), arg.slice(equals + 1));
    } else if (arg[0] === '-' && arg.length > 1) {
      // Some short ones together, of which the last may take a value: -abfFILE is -a -b -f FILE.
      for (let i = 1; i < arg.length; i++) {
        const name = longOf(arg[i]);
        if (i + 1 < arg.length && typeOf(name) === 'string') { withValue(name, `-${arg[i]}`, arg.slice(i + 1)); break; }
        if (i + 1 === arg.length) option(name, `-${arg[i]}`); else tokens.push({ kind: 'option', name, rawName: `-${arg[i]}`, index, value: undefined, inlineValue: undefined });
      }
    } else tokens.push({ kind: 'positional', index, value: arg });
  }
  return tokens;
};

const checkUse = ({ name, rawName, value, inlineValue }, options, allowPositionals, allowNegative) => {
  if (!Object.hasOwn(options, name)) {
    const other = allowNegative && name.startsWith('no-') ? name.slice(3) : '';
    if (!other || !Object.hasOwn(options, other) || own(options[other], 'type') !== 'boolean') {
      throw wrong('UNKNOWN_OPTION', `Unknown option '${rawName}'${allowPositionals ? `. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- ${JSON.stringify(rawName)}` : ''}`);
    }
    name = other;
  }
  const short = own(options[name], 'short'), type = own(options[name], 'type'), both = `${short ? `-${short}, ` : ''}--${name}`;
  if (type === 'string' && typeof value !== 'string') throw wrong('INVALID_OPTION_VALUE', `Option '${both} <value>' argument missing`);
  if (type === 'boolean' && value !== undefined) throw wrong('INVALID_OPTION_VALUE', `Option '${both}' does not take an argument`);
  if (!inlineValue && value?.length > 1 && value[0] === '-') {
    const example = rawName.startsWith('--') ? `'${rawName}=-XYZ'` : `'--${name}=-XYZ' or '${rawName}-XYZ'`;
    throw wrong('INVALID_OPTION_VALUE', `Option '${rawName}' argument is ambiguous.\nDid you forget to specify the option argument for '${rawName}'?\nTo specify an option argument starting with a dash use ${example}.`);
  }
};

const parseArgs = (config = {}) => {
  // The words of `bao -e code words` start one earlier.
  const args = own(config, 'args') ?? process.argv.slice(evaluated ? 1 : 2), strict = own(config, 'strict') ?? true;
  const allowPositionals = own(config, 'allowPositionals') ?? !strict, tokensToo = own(config, 'tokens') ?? false, allowNegative = own(config, 'allowNegative') ?? false;
  const options = own(config, 'options') ?? { __proto__: null };
  if (!Array.isArray(args)) throw check.invalidType('args', 'Array', args);
  check.boolean(strict, 'strict');
  check.boolean(allowPositionals, 'allowPositionals');
  check.boolean(tokensToo, 'tokens');
  check.boolean(allowNegative, 'allowNegative');
  checkOptions(options);
  const tokens = read(args, options), values = { __proto__: null }, positionals = [];
  for (const token of tokens) {
    if (token.kind === 'positional') {
      if (!allowPositionals) throw wrong('UNEXPECTED_POSITIONAL', `Unexpected argument '${token.value}'. This command does not take positional arguments`);
      positionals.push(token.value);
    }
    if (token.kind !== 'option') continue;
    if (strict) checkUse(token, options, allowPositionals, allowNegative);
    if (token.name === '__proto__') continue;
    let { value = true } = token;
    if (allowNegative && token.value === undefined && token.name.startsWith('no-')) { token.name = token.name.slice(3); value = false; }
    const { name } = token;
    if (Object.hasOwn(options, name) && own(options[name], 'multiple')) (values[name] ??= []).push(value); else values[name] = value;
  }
  for (const [name, option] of Object.entries(options)) {
    const standard = own(option, 'default');
    if (standard !== undefined && values[name] === undefined && name !== '__proto__') values[name] = standard;
  }
  return tokensToo ? { values, positionals, tokens } : { values, positionals };
};
module.exports = { parseArgs };
