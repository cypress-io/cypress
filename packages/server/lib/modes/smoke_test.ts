export = {
  run (options: any) {
    // eslint-disable-next-line no-console -- the CLI reads the pong from stdout to verify the binary
    console.log(options.pong)

    return options.pong
  },
}
