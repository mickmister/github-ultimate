'use client';
import dynamic from 'next/dynamic';
const Gallery = dynamic(() => import('../../screenshots/Gallery'), { ssr: false });
export default function Screenshots() { return <Gallery />; }
