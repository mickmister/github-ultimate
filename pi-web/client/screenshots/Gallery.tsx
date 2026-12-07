'use client';
import { useGallery } from './Gallery.hooks';
import { GalleryView } from './Gallery.view';
export default function Gallery() { return <GalleryView model={useGallery()} />; }
