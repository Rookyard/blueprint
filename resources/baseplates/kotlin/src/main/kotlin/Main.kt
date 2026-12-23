fun report(text: String): String =
    countWords(text).take(3).joinToString("\n") { "${it.text.padEnd(12)} ${it.count}" }

fun main(args: Array<String>) {
    println(report(args.joinToString(" ").ifEmpty { "The boat, the tide and the boat" }))
}
