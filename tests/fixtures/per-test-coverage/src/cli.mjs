const [a, b] = process.argv.slice(2).map(Number);
if (a > b) {
  console.log("first");
} else {
  console.log("second");
}
