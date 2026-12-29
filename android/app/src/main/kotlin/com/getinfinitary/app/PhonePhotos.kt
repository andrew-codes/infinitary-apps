package com.getinfinitary.app

import androidx.compose.foundation.ExperimentalFoundationApi
import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import kotlinx.coroutines.launch
import java.io.File
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.TransferableContent
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.hasMediaType
import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneCardLinks
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneJson
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneLimits
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.PhonePictureBudget
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayOutputStream
import java.util.Base64
import java.util.UUID
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A photo the person adds to a message or a steer: scaled to at most 2,048 pixels on its long side and sent as a JPEG,
 * as the iPhone's `PhonePhoto` is. A chip keeps a small copy rather than the whole decoded picture.
 */
class PhonePhoto private constructor(val data: ByteArray, val chip: Bitmap, val width: Int, val height: Int) {
    val id: String = UUID.randomUUID().toString()
    val wire: JsonObject
        get() = JsonObject(mapOf(
            "mimeType" to JsonPrimitive("image/jpeg"),
            "data" to JsonPrimitive(Base64.getEncoder().encodeToString(data)),
            "name" to JsonPrimitive("Photo.jpg"),
        ))

    class Refused(message: String) : Exception(message)

    companion object {
        /** The longest side a photo is sent at, in pixels. */
        const val LONGEST = 2048
        /** One photo's JPEG bytes at most, as the iPhone keeps them. */
        const val MOST_BYTES = 5 * 1024 * 1024

        /** Reads a picked photo, as the Photo Picker hands it, already turned upright by the decoder. */
        suspend fun read(resolver: ContentResolver, uri: Uri): PhonePhoto = withContext(Dispatchers.IO) {
            val source = ImageDecoder.createSource(resolver, uri)
            val bitmap = runCatching {
                ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                    val (width, height) = fitted(info.size.width, info.size.height)
                    decoder.setTargetSize(width, height)
                    // A hardware bitmap cannot be read back to compress it.
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                }
            }.getOrElse { throw Refused(PhoneMessages.`phoneComposerPhotoFailed`()) }
            of(bitmap)
        }

        /** The size a picture of `width` by `height` is sent at: its own, or scaled so the long side is [LONGEST]. */
        fun fitted(width: Int, height: Int): Pair<Int, Int> {
            val long = max(width, height)
            if (long <= LONGEST) return width to height
            val scale = LONGEST.toDouble() / long
            return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
        }

        fun of(bitmap: Bitmap): PhonePhoto {
            val out = ByteArrayOutputStream()
            bitmap.compress(Bitmap.CompressFormat.JPEG, 85, out)
            val data = out.toByteArray()
            if (data.size > MOST_BYTES || (data.size + 2) / 3 * 4 > PhoneLimits.imageBase64) {
                throw Refused(PhoneMessages.`phoneComposerPhotoTooLarge`())
            }
            val side = 132.0 / max(1, min(bitmap.width, bitmap.height))
            val chip = if (side >= 1) bitmap else Bitmap.createScaledBitmap(
                bitmap, max(1, (bitmap.width * side).roundToInt()), max(1, (bitmap.height * side).roundToInt()), true,
            )
            return PhonePhoto(data, chip, bitmap.width, bitmap.height)
        }
    }
}

/** The words for a photo past a box's budget: the Mac's words for a whole set, or the box's own. */
fun picturesBudgetWords(sets: Boolean, failed: String): String =
    if (sets) PhoneMessages.`composerPicturesBudget`(`max` = PhoneCardLinks.number(PhonePictureBudget.SET_BYTES / 1_000_000)) else failed

/**
 * Adds picked photos to a box in order, each read only once the one before it was weighed (`PhonePictureBudget`), so a
 * budget already spent reads no more. Returns what to say under the box, or null.
 */
suspend fun addPickedPhotos(
    resolver: ContentResolver,
    picked: List<Uri>,
    held: () -> List<PhonePhoto>,
    add: (PhonePhoto) -> Unit,
    sets: Boolean,
    failed: String,
): String? {
    var problem: String? = null
    for (uri in picked) {
        if (!PhonePictureBudget.hasRoom(held().map { it.data.size }, sets)) return picturesBudgetWords(sets, failed)
        val photo = try { PhonePhoto.read(resolver, uri) } catch (refused: PhonePhoto.Refused) { problem = refused.message; continue }
        if (!PhonePictureBudget.takes(photo.data.size, held().map { it.data.size }, sets)) {
            problem = picturesBudgetWords(sets, failed)
            continue
        }
        add(photo)
    }
    return problem
}

/**
 * What a box's field is handed by Paste, from its menu or Ctrl+V, by a drop or by the keyboard: each item of a clip that
 * names a picture and holds no words goes to `add` as the box's Photos button's would, and the rest pastes as words, as the
 * iPhone's boxes take a paste. A picture a keyboard hands over can be read only until the InputContentInfo inside `grant`
 * is collected, so `add` holds the content it is given until its read ends.
 */
@OptIn(ExperimentalFoundationApi::class)
fun takePictures(content: TransferableContent, add: (pictures: List<Uri>, grant: Any) -> Unit): TransferableContent? {
    if (!content.hasMediaType(MediaType.Image)) return content
    val pictures = mutableListOf<Uri>()
    val rest = content.consume { item -> item.text == null && item.uri?.also(pictures::add) != null }
    if (pictures.isNotEmpty()) add(pictures, content)
    return rest
}

/**
 * A box's photos waiting to be sent, in one row that scrolls sideways (docs/composer.md, "Pictures waiting to be sent"): a
 * press on a photo opens it full screen, and only the cross on its corner removes it.
 */
@Composable
fun PhotoChips(photos: List<PhonePhoto>, tag: String, remove: (PhonePhoto) -> Unit) {
    // Kept by id, so the viewer stays on its photo through a turn of the phone and through photos that join or leave.
    var shown by rememberSaveable { mutableStateOf<String?>(null) }
    var opener by rememberSaveable { mutableStateOf<String?>(null) }
    var returning by remember { mutableStateOf<String?>(null) }
    Row(Modifier.horizontalScroll(rememberScrollState())) {
        for (photo in photos) key(photo.id) {
            val press = remember { FocusRequester() }
            PhotoChip(photo, tag, press, open = { opener = photo.id; shown = photo.id }, remove = { remove(photo) })
            if (returning == photo.id) LaunchedEffect(Unit) { press.requestFocus(); returning = null }
        }
    }
    val id = shown ?: return
    val at = photos.indexOfFirst { it.id == id }
    if (at < 0) { LaunchedEffect(id) { shown = null }; return }
    WaitingPhotoViewer(
        photos, at, show = { shown = it.id },
        remove = {
            // The next photo takes its place, or the one before at the end; with none left the viewer closes.
            shown = (photos.getOrNull(at + 1) ?: photos.getOrNull(at - 1))?.id
            remove(photos[at])
        },
        close = {
            returning = opener.takeIf { kept -> photos.any { it.id == kept } } ?: id
            shown = null
        },
    )
}

/**
 * One photo with its cross. The cross's 48 dp touch area runs past the photo's end rather than over it, so a tap meant to
 * look never removes; it covers only the photo's last 12 dp, where the cross is drawn.
 */
@Composable
private fun PhotoChip(photo: PhonePhoto, tag: String, press: FocusRequester, open: () -> Unit, remove: () -> Unit) {
    val palette = LocalPalette.current
    val shape = RoundedCornerShape(8.dp)
    val presses = remember { MutableInteractionSource() }
    val focused by presses.collectIsFocusedAsState()
    Box(Modifier.size(width = 84.dp, height = 48.dp)) {
        Box(
            Modifier.size(48.dp).clip(RoundedCornerShape(10.dp)).focusRequester(press)
                .clickable(presses, LocalIndication.current, role = Role.Button, onClick = open).testTag(tag)
                .semantics { contentDescription = PhoneMessages.`composerPictureOpen`(PhoneMessages.`sentPictureUnnamed`()) },
            contentAlignment = Alignment.Center,
        ) {
            Image(
                photo.chip.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop,
                // A focus tint alone is lost on a dark or busy photo, so a focused one is ringed.
                modifier = Modifier.size(44.dp).clip(shape).border(if (focused) 2.dp else 1.dp, if (focused) palette.accent else palette.line, shape),
            )
        }
        Box(
            Modifier.align(Alignment.TopEnd).size(48.dp).clickable(role = Role.Button, onClick = remove).testTag("$tag-remove")
                .semantics { contentDescription = PhoneMessages.`phoneCommonRemovePhoto`() },
        ) {
            Icon(
                PhoneIcons.close, contentDescription = null, tint = palette.text,
                modifier = Modifier.size(20.dp).background(palette.surface, CircleShape).border(1.dp, palette.line, CircleShape).padding(4.dp),
            )
        }
    }
}

/** The viewer a press on a waiting photo opens, as the Mac's: it pages that box's photos and takes the shown one out. */
@Composable
private fun WaitingPhotoViewer(photos: List<PhonePhoto>, at: Int, show: (PhonePhoto) -> Unit, remove: () -> Unit, close: () -> Unit) {
    val photo = photos[at]
    // Only the shown photo is written out: a set can hold 12 MB.
    val source = remember(photo.id) { "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(photo.data) }
    val presentation = PhoneJson.obj("type" to JsonPrimitive("pictures"), "pictures" to PhoneJson.list(photos.map {
        PhoneJson.obj(
            "key" to JsonPrimitive(it.id), "src" to JsonPrimitive(if (it === photo) source else ""),
            "alt" to JsonPrimitive(PhoneMessages.`sentPictureUnnamed`()), "width" to JsonPrimitive(it.width), "height" to JsonPrimitive(it.height),
        )
    }))
    // The photos travel inside the page, so the viewer asks the computer for nothing.
    val assets = remember { PhoneCardAssets(read = { _, _ -> throw PhoneError.InvalidReply }, font = { null }) }
    CardPictureViewer(
        presentation, assets, at, onPage = { show(photos[it]) }, onClose = close,
        title = PhoneMessages.`composerPicturesNotSent`(), onRemove = remove,
    )
}

/**
 * Take photo, as the iPhone's camera in Add photos: the system camera writes one picture into a copy this app lends it
 * through its file provider, and `taken` reads that copy, which is deleted once read. Returns null on a phone with no
 * camera, so the menu offers only Choose photos. The app declares the camera for joining by code, so Android lends the
 * camera to another app's capture only once this app holds that permission: the first press asks for it, and `refused`
 * runs when the person turns it down, or Android no longer asks because they did before.
 */
@Composable
fun rememberTakePhoto(refused: () -> Unit, taken: suspend (Uri) -> Unit): (() -> Unit)? {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    var shot by rememberSaveable { mutableStateOf<String?>(null) }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        val file = shot?.let(::File) ?: return@rememberLauncherForActivityResult
        shot = null
        if (!saved) { file.delete(); return@rememberLauncherForActivityResult }
        scope.launch { try { taken(Uri.fromFile(file)) } finally { file.delete() } }
    }
    fun open() {
        val file = File(File(context.cacheDir, "card-photos").apply { mkdirs() }, "${UUID.randomUUID()}.jpg")
        shot = file.path
        // A phone with a camera but no app that answers a capture opens nothing.
        if (runCatching { camera.launch(FileProvider.getUriForFile(context, CardFileViewer.authority(context), file)) }.isFailure) {
            shot = null
            file.delete()
        }
    }
    val allow = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> if (granted) open() else refused() }
    if (!hasCamera) return null
    return {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) open()
        else allow.launch(Manifest.permission.CAMERA)
    }
}
