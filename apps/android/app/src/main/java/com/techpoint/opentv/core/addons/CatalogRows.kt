package com.techpoint.opentv.core.addons

/**
 * One section row. [lists] are Rust-core lists (`tmdb` RPC) tried in order; when all of them
 * fail or come back empty the hidden Cinemeta/Kitsu catalog [url] is used (empty = no fallback),
 * shown under [fallbackTitle] when given.
 */
data class CatalogSpec(
    val id: String,
    val title: String,
    val url: String,
    val lists: List<String> = emptyList(),
    val fallbackTitle: String? = null,
)

/**
 * Built-in rows of Inicio / Películas / Series / Kids / Anime (pure, unit-tested).
 *
 * Owner rule: TMDB (through the Rust core) feeds every row; Cinemeta and Kitsu are only hidden
 * fallbacks for a row whose TMDB list is unavailable (no key, offline, error, empty).
 */
object CatalogRows {
    const val CINEMETA = "https://v3-cinemeta.strem.io"
    const val KITSU = "https://anime-kitsu.strem.fun"

    // TMDB genre ids (movie / tv lists differ).
    const val MOVIE_ACTION = 28
    const val MOVIE_COMEDY = 35
    const val MOVIE_DRAMA = 18
    const val MOVIE_HORROR = 27
    const val MOVIE_SCIFI = 878
    const val TV_COMEDY = 35
    const val TV_CRIME = 80
    const val TV_DRAMA = 18
    const val TV_SCIFI_FANTASY = 10765

    /** Cinemeta genre name -> TMDB genre id, per kind ("movie" / "series"). */
    fun tmdbGenreId(kind: String, cinemetaGenre: String): Int? {
        val g = cinemetaGenre.lowercase()
        return if (kind == "movie") {
            when (g) {
                "action" -> 28
                "adventure" -> 12
                "comedy" -> 35
                "crime" -> 80
                "drama" -> 18
                "family" -> 10751
                "horror" -> 27
                "sci-fi" -> 878
                "thriller" -> 53
                "romance" -> 10749
                else -> null
            }
        } else {
            when (g) {
                "action", "adventure" -> 10759
                "comedy" -> 35
                "crime" -> 80
                "drama" -> 18
                "mystery" -> 9648
                "sci-fi", "fantasy" -> 10765
                "family", "kids" -> 10762
                else -> null
            }
        }
    }

    private fun movieGenre(id: Int) = "cat:movie:genre:$id"
    private fun tvGenre(id: Int) = "cat:tv:genre:$id"

    private fun cin(path: String) = "$CINEMETA/catalog/$path.json"

    private fun hashSeed(s: String): Int {
        var h = 0x811c9dc5.toInt()
        for (ch in s) {
            h = (h xor ch.code) * 0x01000193
        }
        return h
    }

    /** Picks [count] distinct rows deterministically for [seedKey] (stable all day, rotates daily). */
    fun <T> pickDailyRows(pool: List<T>, count: Int, seedKey: String): List<T> {
        if (pool.size <= count) return pool
        var state = hashSeed(seedKey).toUInt()
        val shuffled = pool.toMutableList()
        for (i in shuffled.lastIndex downTo 1) {
            state = state * 1664525u + 1013904223u
            val j = (state % (i + 1).toUInt()).toInt()
            val tmp = shuffled[i]
            shuffled[i] = shuffled[j]
            shuffled[j] = tmp
        }
        return shuffled.take(count)
    }

    /** Maps "YYYY-MM-DD" to a 3-day bucket ("p:<n>") so bottom rows rotate every 3 days. */
    fun rotationPeriodKey(dayKey: String = SectionContent.localDayKey(), periodDays: Int = 3): String {
        val parts = dayKey.trim().split('-')
        if (parts.size != 3) return dayKey
        val y = parts[0].toIntOrNull() ?: return dayKey
        val m = parts[1].toIntOrNull() ?: return dayKey
        val d = parts[2].toIntOrNull() ?: return dayKey
        val cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"))
        cal.clear()
        cal.set(y, m - 1, d, 0, 0, 0)
        val days = cal.timeInMillis / 86_400_000L
        return "p:${days / periodDays.coerceAtLeast(1)}"
    }

    fun specs(section: String, dayKey: String = SectionContent.localDayKey()): List<CatalogSpec> {
        val period = rotationPeriodKey(dayKey, 3)
        return when (section) {
            "home" -> {
                val rotating = listOf(
                    CatalogSpec("spanish_movies", "Cine en español", cin("movie/top/genre=Drama"), listOf("cat:movie:spanish")),
                    CatalogSpec("classic_movies", "Clásicas inolvidables", cin("movie/imdbRating"), listOf("cat:movie:classics")),
                    CatalogSpec("short_movies", "Cortas · ≤ 90 min", cin("movie/top/genre=Comedy"), listOf("cat:movie:short:90")),
                    CatalogSpec("home_miniseries", "Miniseries para maratonear", cin("series/imdbRating"), listOf("cat:tv:miniseries")),
                    CatalogSpec("home_gems", "Joyas ocultas", cin("movie/imdbRating"), listOf("cat:movie:hidden_gems")),
                    CatalogSpec("home_90s", "Clásicas de los 90", cin("movie/imdbRating"), listOf("cat:movie:90s")),
                    CatalogSpec("home_2000s", "Nostalgia de los 2000", cin("movie/top"), listOf("cat:movie:2000s")),
                    CatalogSpec("home_korean", "Doramas y series coreanas", cin("series/top/genre=Drama"), listOf("cat:tv:korean")),
                    CatalogSpec("home_fantasy", "Fantasía", cin("movie/top/genre=Fantasy"), listOf("cat:movie:fantasy")),
                    CatalogSpec("home_doc", "Documentales", cin("movie/top/genre=Documentary"), listOf("cat:movie:doc")),
                    CatalogSpec("home_horror", "Terror y suspenso", cin("movie/top/genre=Horror"), listOf(movieGenre(MOVIE_HORROR))),
                    CatalogSpec("home_romance", "Romance", cin("movie/top/genre=Romance"), listOf(movieGenre(10749))),
                )
                listOf(
                    CatalogSpec("home_trend_movies", "Tendencias de la semana · Películas", cin("movie/top"), listOf("cat:movie:trending")),
                    CatalogSpec("home_trend_series", "Tendencias de la semana · Series", cin("series/top"), listOf("cat:tv:trending")),
                    CatalogSpec("home_pop_movies", "Popular · Películas", cin("movie/imdbRating"), listOf("cat:movie:popular")),
                    CatalogSpec("home_pop_series", "Popular · Series", cin("series/imdbRating"), listOf("cat:tv:popular")),
                    CatalogSpec("action_movies", "Acción y aventura", cin("movie/top/genre=Action"), listOf(movieGenre(MOVIE_ACTION))),
                    CatalogSpec("scifi_movies", "Ciencia ficción", cin("movie/top/genre=Sci-Fi"), listOf(movieGenre(MOVIE_SCIFI))),
                    CatalogSpec("comedy_movies", "Comedia", cin("movie/top/genre=Comedy"), listOf(movieGenre(MOVIE_COMEDY))),
                ) + pickDailyRows(rotating, 2, "rows:home:$period")
            }
            "movies" -> {
                val rotating = listOf(
                    CatalogSpec("m_classics", "Clásicas inolvidables", cin("movie/imdbRating"), listOf("cat:movie:classics")),
                    CatalogSpec("m_short", "Cortas · ≤ 90 min", cin("movie/top/genre=Comedy"), listOf("cat:movie:short:90")),
                    CatalogSpec("m_spanish", "Cine en español", cin("movie/top/genre=Drama"), listOf("cat:movie:spanish")),
                    CatalogSpec("m_gems", "Joyas ocultas", cin("movie/imdbRating"), listOf("cat:movie:hidden_gems")),
                    CatalogSpec("m_90s", "Clásicas de los 90", cin("movie/imdbRating"), listOf("cat:movie:90s")),
                    CatalogSpec("m_2000s", "Nostalgia de los 2000", cin("movie/top"), listOf("cat:movie:2000s")),
                    CatalogSpec("m_fantasy", "Fantasía", cin("movie/top/genre=Fantasy"), listOf("cat:movie:fantasy")),
                    CatalogSpec("m_war", "Bélicas e historia", cin("movie/top/genre=War"), listOf("cat:movie:war")),
                    CatalogSpec("m_doc", "Documentales", cin("movie/top/genre=Documentary"), listOf("cat:movie:doc")),
                    CatalogSpec("m_romance", "Romance", cin("movie/top/genre=Romance"), listOf(movieGenre(10749))),
                    CatalogSpec("m_crime", "Crimen", cin("movie/top/genre=Crime"), listOf(movieGenre(80))),
                    CatalogSpec("m_thriller", "Suspenso", cin("movie/top/genre=Thriller"), listOf(movieGenre(53))),
                )
                listOf(
                    CatalogSpec("m_trend", "Tendencias de la semana", cin("movie/top"), listOf("cat:movie:trending")),
                    CatalogSpec("m_rating", "Popular · Películas", cin("movie/imdbRating"), listOf("cat:movie:popular")),
                    CatalogSpec("m_action", "Acción", cin("movie/top/genre=Action"), listOf(movieGenre(MOVIE_ACTION))),
                    CatalogSpec("m_horror", "Terror y suspenso", cin("movie/top/genre=Horror"), listOf(movieGenre(MOVIE_HORROR))),
                    CatalogSpec("m_scifi", "Ciencia ficción", cin("movie/top/genre=Sci-Fi"), listOf(movieGenre(MOVIE_SCIFI))),
                    CatalogSpec("m_comedy", "Comedia", cin("movie/top/genre=Comedy"), listOf(movieGenre(MOVIE_COMEDY))),
                    CatalogSpec("m_drama", "Drama", cin("movie/top/genre=Drama"), listOf(movieGenre(MOVIE_DRAMA))),
                ) + pickDailyRows(rotating, 2, "rows:movies:$period")
            }
            "series" -> {
                val rotating = listOf(
                    CatalogSpec("s_mini", "Miniseries", cin("series/imdbRating"), listOf("cat:tv:miniseries")),
                    CatalogSpec("s_spanish", "Series en español", cin("series/top/genre=Drama"), listOf("cat:tv:spanish")),
                    CatalogSpec("s_korean", "Doramas y series coreanas", cin("series/top/genre=Drama"), listOf("cat:tv:korean")),
                    CatalogSpec("s_doc", "Docuseries", cin("series/top/genre=Documentary"), listOf("cat:tv:doc")),
                    CatalogSpec("s_action", "Acción y aventura", cin("series/top/genre=Action"), listOf(tvGenre(10759))),
                    CatalogSpec("s_mystery", "Misterio", cin("series/top/genre=Mystery"), listOf(tvGenre(9648))),
                    CatalogSpec("s_top_rated", "Mejor valoradas", cin("series/imdbRating"), listOf("cat:tv:top")),
                )
                listOf(
                    CatalogSpec("s_trend", "Tendencias de la semana", cin("series/top"), listOf("cat:tv:trending")),
                    CatalogSpec("s_rating", "Popular · Series", cin("series/imdbRating"), listOf("cat:tv:popular")),
                    CatalogSpec("s_drama", "Drama", cin("series/top/genre=Drama"), listOf(tvGenre(TV_DRAMA))),
                    CatalogSpec("s_crime", "Crimen y misterio", cin("series/top/genre=Crime"), listOf(tvGenre(TV_CRIME))),
                    CatalogSpec("s_scifi", "Ciencia ficción y fantasía", cin("series/top/genre=Sci-Fi"), listOf(tvGenre(TV_SCIFI_FANTASY))),
                    CatalogSpec("s_comedy", "Comedia", cin("series/top/genre=Comedy"), listOf(tvGenre(TV_COMEDY))),
                ) + pickDailyRows(rotating, 2, "rows:series:$period")
            }
            // Rule: Kids = all-ages ratings (MX "AA"/"A", US "G"/"PG" fallback; TV needs the Kids
            // genre) from TMDB; without a TMDB key, Cinemeta's Family genre (never general Animation).
            "kids" -> {
                val rotating = listOf(
                    CatalogSpec("k_adventure", "Aventuras en familia", cin("movie/top/genre=Family"), listOf(SectionContent.KIDS_MOVIES_ADVENTURE), "Aventuras familiares"),
                    CatalogSpec("k_comedy", "Comedias para reír juntos", cin("movie/top/genre=Family"), listOf(SectionContent.KIDS_MOVIES_COMEDY), "Comedias familiares"),
                    CatalogSpec("k_fantasy", "Magia y fantasía", cin("movie/top/genre=Family"), listOf(SectionContent.KIDS_MOVIES_FANTASY), "Fantasía familiar"),
                    CatalogSpec("k_music", "Musicales y canciones", cin("movie/imdbRating/genre=Family"), listOf(SectionContent.KIDS_MOVIES_MUSIC), "Musicales en familia"),
                    CatalogSpec("k_short", "Cortas · ≤ 90 min", cin("movie/top/genre=Family"), listOf(SectionContent.KIDS_MOVIES_SHORT), "Películas cortas"),
                    CatalogSpec("k_tv_anim", "Caricaturas y animación", cin("series/top/genre=Family"), listOf(SectionContent.KIDS_TV_ANIMATED), "Series animadas familiares"),
                )
                listOf(
                    CatalogSpec("k_movies", "Películas para todos", cin("movie/top/genre=Family"), listOf(SectionContent.KIDS_MOVIES_POPULAR), "Películas familiares"),
                    CatalogSpec("k_series", "Series infantiles", cin("series/top/genre=Family"), listOf(SectionContent.KIDS_TV_POPULAR), "Series para toda la familia"),
                    CatalogSpec("k_animated", "Animadas para niños", cin("movie/imdbRating/genre=Family"), listOf(SectionContent.KIDS_MOVIES_ANIMATED), "Favoritas de la familia"),
                    CatalogSpec("k_series_top", "Las favoritas de los niños", cin("series/imdbRating/genre=Family"), listOf(SectionContent.KIDS_TV_TOP), "Series favoritas de la familia"),
                    CatalogSpec("k_classics", "Clásicos familiares", cin("movie/imdbRating/genre=Family"), listOf(SectionContent.KIDS_MOVIES_TOP), "Clásicos para todos"),
                ) + pickDailyRows(rotating, 2, "rows:kids:$period")
            }
            // 100 % TMDB Japanese animation (Spanish titles, IMDb ids, exact movie/series types, zero Kitsu duplicates).
            "anime" -> {
                val rotating = listOf(
                    CatalogSpec("a_action", "Acción y aventura", "", listOf("anime:action")),
                    CatalogSpec("a_classics", "Clásicos del anime", "", listOf("anime:classics")),
                    CatalogSpec("a_scifi", "Fantasía y ciencia ficción", "", listOf("anime:scifi")),
                    CatalogSpec("a_comedy", "Comedia anime", "", listOf("anime:comedy")),
                    CatalogSpec("a_drama", "Drama anime", "", listOf("anime:drama")),
                    CatalogSpec("a_romance", "Romance anime", "", listOf("anime:romance")),
                    CatalogSpec("a_mystery", "Misterio y thriller anime", "", listOf("anime:mystery")),
                )
                listOf(
                    CatalogSpec("a_season", "Tendencias de la temporada", "", listOf("anime:season")),
                    CatalogSpec("a_airing", "En emisión", "", listOf("anime:airing")),
                    CatalogSpec("a_popular", "Más populares", "", listOf("anime:popular")),
                    CatalogSpec("a_rated", "Mejor valorados", "", listOf("anime:top")),
                ) + pickDailyRows(rotating, 2, "rows:anime:$period") + listOf(
                    CatalogSpec("a_movies", "Películas de anime", "", listOf("anime:movies")),
                )
            }
            else -> emptyList()
        }
    }

    /** How a core list's items are mapped. */
    enum class ListKind { KIDS, CATALOG, ANIME_TMDB, ANIME_KITSU }

    fun listKind(list: String): ListKind = when {
        list == SectionContent.ANIME_SEASON -> ListKind.ANIME_KITSU
        list.startsWith("anime:") -> ListKind.ANIME_TMDB
        list.startsWith("kids-") -> ListKind.KIDS
        else -> ListKind.CATALOG
    }
}
